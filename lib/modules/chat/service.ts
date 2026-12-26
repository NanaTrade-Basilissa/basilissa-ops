import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/platform/prisma";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { isChatEnabled } from "@/lib/platform/features";
import { sendEmployeePushNotification } from "@/lib/platform/push";
import { resolveStorageUrl } from "@/lib/platform/r2";

function slugifyChannel(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "new-channel"
  );
}

function formatRoleLabel(jobTitle: string | null): string {
  if (jobTitle && jobTitle.trim()) return jobTitle.trim();
  return "Staff";
}

export async function authenticateChatRequest(request: NextRequest) {
  if (!(await isChatEnabled())) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "FEATURE_DISABLED", message: "Staff chat is currently disabled." },
        { status: 404 },
      ),
    };
  }

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const verification = await verifyActiveDeviceSession(bearerToken);

  if (!verification.ok) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          ok: false,
          error: verification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
          message: verification.message,
        },
        { status: 401 },
      ),
    };
  }

  return {
    ok: true as const,
    employeeId: verification.payload.employeeId,
  };
}

/**
 * Ensures `#general` and each of the employee's active assigned branch channels exist
 * and that the employee is enrolled as a member. Safe to call on every inbox load.
 */
export async function ensureDefaultChannelsForEmployee(employeeId: string) {
  const general = await prisma.chatConversation.upsert({
    where: { slug: "general" },
    create: {
      type: "CHANNEL",
      slug: "general",
      name: "general",
      description: "Company-wide team updates",
      isPublic: true,
    },
    update: {},
    select: { id: true },
  });

  await prisma.chatMember.upsert({
    where: {
      conversationId_employeeId: {
        conversationId: general.id,
        employeeId,
      },
    },
    create: {
      conversationId: general.id,
      employeeId,
      role: "MEMBER",
    },
    update: {},
  });

  const assignments = await prisma.employeeBranchAssignment.findMany({
    where: {
      employeeId,
      validTo: null,
      branch: { isActive: true },
    },
    include: {
      branch: { select: { id: true, name: true } },
    },
  });

  for (const assignment of assignments) {
    const branchSlug = `branch-${assignment.branch.id}`;
    const channelName = slugifyChannel(assignment.branch.name);
    const branchChannel = await prisma.chatConversation.upsert({
      where: { slug: branchSlug },
      create: {
        type: "CHANNEL",
        slug: branchSlug,
        name: channelName,
        description: `${assignment.branch.name} · Branch team channel`,
        isPublic: false,
        branchId: assignment.branch.id,
      },
      update: { isPublic: false },
      select: { id: true },
    });

    await prisma.chatMember.upsert({
      where: {
        conversationId_employeeId: {
          conversationId: branchChannel.id,
          employeeId,
        },
      },
      create: {
        conversationId: branchChannel.id,
        employeeId,
        role: "MEMBER",
      },
      update: {},
    });
  }
}

export async function listEmployeeConversations(employeeId: string) {
  await ensureDefaultChannelsForEmployee(employeeId);

  const memberships = await prisma.chatMember.findMany({
    where: { employeeId },
    include: {
      conversation: {
        include: {
          _count: { select: { members: true } },
          members: {
            include: {
              employee: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  jobTitle: true,
                  avatarUrl: true,
                  branchAssignments: {
                    where: { validTo: null },
                    orderBy: { isPrimary: "desc" },
                    take: 1,
                    include: { branch: { select: { name: true } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  // Compute per-conversation unread counts efficiently in parallel
  const enriched = await Promise.all(
    memberships.map(async (m) => {
      const unreadCount = await prisma.chatMessage.count({
        where: {
          conversationId: m.conversationId,
          deletedAt: null,
          senderEmployeeId: { not: employeeId },
          createdAt: { gt: m.lastReadAt },
        },
      });
      return { membership: m, unreadCount };
    }),
  );

  const channels = [];
  const directMessages = [];
  let totalUnread = 0;

  for (const { membership, unreadCount } of enriched) {
    const conv = membership.conversation;
    totalUnread += unreadCount;

    if (conv.type === "CHANNEL") {
      channels.push({
        id: conv.id,
        type: "CHANNEL" as const,
        slug: conv.slug,
        name: conv.name,
        description: conv.description || "Team channel",
        isPublic: conv.isPublic,
        memberCount: conv._count.members,
        unreadCount,
        lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
        lastMessagePreview: conv.lastMessagePreview,
        lastMessageSenderName: conv.lastMessageSenderName,
      });
    } else {
      const otherMember = conv.members.find((cm) => cm.employeeId !== employeeId);
      const otherEmp = otherMember?.employee;
      const otherName = otherEmp
        ? `${otherEmp.firstName} ${otherEmp.lastName}`.trim()
        : conv.name;
      const otherRole = otherEmp
        ? formatRoleLabel(otherEmp.jobTitle)
        : "Staff";
      const otherBranch = otherEmp?.branchAssignments?.[0]?.branch?.name ?? "Basilissa";
      const signedAvatar = otherEmp?.avatarUrl
        ? await resolveStorageUrl(otherEmp.avatarUrl)
        : null;

      directMessages.push({
        id: conv.id,
        type: "DIRECT" as const,
        name: otherName,
        role: otherRole,
        branch: otherBranch,
        avatarUrl: signedAvatar,
        otherEmployeeId: otherEmp?.id ?? null,
        unreadCount,
        lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
        lastMessagePreview: conv.lastMessagePreview,
        lastMessageSenderName: conv.lastMessageSenderName,
      });
    }
  }

  // Sort: #general first, then most recently active channels, then alphabetical
  channels.sort((a, b) => {
    if (a.slug === "general") return -1;
    if (b.slug === "general") return 1;
    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return a.name.localeCompare(b.name);
  });

  directMessages.sort((a, b) => {
    const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
    const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return a.name.localeCompare(b.name);
  });

  return { channels, directMessages, totalUnread };
}

export async function listChatDirectory(employeeId: string) {
  await ensureDefaultChannelsForEmployee(employeeId);

  const [myMemberships, allPublicChannels, activeEmployees] = await Promise.all([
    prisma.chatMember.findMany({
      where: { employeeId },
      select: { conversationId: true },
    }),
    prisma.chatConversation.findMany({
      where: { type: "CHANNEL", isPublic: true, branchId: null },
      orderBy: [{ name: "asc" }],
      include: { _count: { select: { members: true } } },
    }),
    prisma.employee.findMany({
      where: {
        status: "ACTIVE",
        id: { not: employeeId },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        avatarUrl: true,
        branchAssignments: {
          where: { validTo: null },
          orderBy: { isPrimary: "desc" },
          take: 1,
          include: { branch: { select: { name: true } } },
        },
      },
    }),
  ]);

  const joinedIds = new Set(myMemberships.map((m) => m.conversationId));

  const publicChannels = allPublicChannels
    .filter((ch) => !joinedIds.has(ch.id))
    .map((ch) => ({
      id: ch.id,
      name: ch.name,
      description: ch.description || "Public channel",
      memberCount: ch._count.members,
    }));

  const employees = await Promise.all(
    activeEmployees.map(async (emp) => ({
      id: emp.id,
      name: `${emp.firstName} ${emp.lastName}`.trim(),
      role: formatRoleLabel(emp.jobTitle),
      branch: emp.branchAssignments?.[0]?.branch?.name ?? "Basilissa",
      avatarUrl: emp.avatarUrl ? await resolveStorageUrl(emp.avatarUrl) : null,
    })),
  );

  return { publicChannels, employees };
}

export async function createChannelConversation(
  creatorEmployeeId: string,
  input: { name?: string; description?: string; memberIds?: string[]; isPublic?: boolean },
) {
  const displayName = (input.name || "").trim() || "New Channel";
  const slugBase = slugifyChannel(displayName);

  // Ensure unique slug by appending short suffix if needed
  const existing = await prisma.chatConversation.findUnique({
    where: { slug: slugBase },
    select: { id: true },
  });
  const slug = existing ? `${slugBase}-${Date.now().toString(36).slice(-4)}` : slugBase;

  const uniqueMemberIds = Array.from(
    new Set([creatorEmployeeId, ...(input.memberIds ?? []).filter(Boolean)]),
  );

  const conv = await prisma.chatConversation.create({
    data: {
      type: "CHANNEL",
      slug,
      name: slugBase,
      description:
        input.description?.trim() ||
        `${uniqueMemberIds.length} ${uniqueMemberIds.length === 1 ? "member" : "members"} · Public channel`,
      isPublic: input.isPublic ?? true,
      createdByEmployeeId: creatorEmployeeId,
      members: {
        create: uniqueMemberIds.map((empId) => ({
          employeeId: empId,
          role: empId === creatorEmployeeId ? "OWNER" : "MEMBER",
        })),
      },
    },
    include: { _count: { select: { members: true } } },
  });

  return {
    id: conv.id,
    type: "CHANNEL" as const,
    slug: conv.slug,
    name: conv.name,
    description: conv.description || "Team channel",
    isPublic: conv.isPublic,
    memberCount: conv._count.members,
    unreadCount: 0,
    lastMessageAt: null,
    lastMessagePreview: null,
    lastMessageSenderName: null,
  };
}

export async function getOrCreateDirectConversation(
  employeeId: string,
  targetEmployeeId: string,
) {
  if (employeeId === targetEmployeeId) {
    throw new Error("Cannot start a direct message with yourself.");
  }

  const target = await prisma.employee.findUnique({
    where: { id: targetEmployeeId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      jobTitle: true,
      avatarUrl: true,
      branchAssignments: {
        where: { validTo: null },
        orderBy: { isPrimary: "desc" },
        take: 1,
        include: { branch: { select: { name: true } } },
      },
    },
  });

  if (!target) {
    throw new Error("Selected colleague was not found.");
  }

  const directKey = [employeeId, targetEmployeeId].sort().join(":");

  const conv = await prisma.chatConversation.upsert({
    where: { directKey },
    create: {
      type: "DIRECT",
      name: `${target.firstName} ${target.lastName}`.trim(),
      isPublic: false,
      directKey,
      createdByEmployeeId: employeeId,
      members: {
        create: [
          { employeeId, role: "MEMBER" },
          { employeeId: targetEmployeeId, role: "MEMBER" },
        ],
      },
    },
    update: {},
    select: {
      id: true,
      lastMessageAt: true,
      lastMessagePreview: true,
      lastMessageSenderName: true,
    },
  });

  const signedTargetAvatar = target.avatarUrl
    ? await resolveStorageUrl(target.avatarUrl)
    : null;

  return {
    id: conv.id,
    type: "DIRECT" as const,
    name: `${target.firstName} ${target.lastName}`.trim(),
    role: formatRoleLabel(target.jobTitle),
    branch: target.branchAssignments?.[0]?.branch?.name ?? "Basilissa",
    avatarUrl: signedTargetAvatar,
    otherEmployeeId: target.id,
    unreadCount: 0,
    lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
    lastMessagePreview: conv.lastMessagePreview,
    lastMessageSenderName: conv.lastMessageSenderName,
  };
}

export async function joinPublicChannel(employeeId: string, conversationId: string) {
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, type: true, isPublic: true, name: true, description: true, slug: true },
  });

  if (!conv || conv.type !== "CHANNEL" || !conv.isPublic) {
    throw new Error("Channel not found or is private.");
  }

  await prisma.chatMember.upsert({
    where: { conversationId_employeeId: { conversationId, employeeId } },
    create: { conversationId, employeeId, role: "MEMBER" },
    update: {},
  });

  return conv;
}

export async function listConversationMessages(
  employeeId: string,
  conversationId: string,
  afterIso?: string | null,
) {
  const membership = await prisma.chatMember.findUnique({
    where: { conversationId_employeeId: { conversationId, employeeId } },
  });

  if (!membership) {
    // Allow auto-joining if it's a public channel
    const conv = await prisma.chatConversation.findUnique({
      where: { id: conversationId },
      select: { type: true, isPublic: true },
    });
    if (!conv || conv.type !== "CHANNEL" || !conv.isPublic) {
      return { ok: false as const, error: "FORBIDDEN" };
    }
    await prisma.chatMember.create({
      data: { conversationId, employeeId, role: "MEMBER" },
    });
  }

  const afterDate = afterIso ? new Date(afterIso) : null;
  const validAfter = afterDate && !Number.isNaN(afterDate.getTime()) ? afterDate : null;

  const rawMessages = await prisma.chatMessage.findMany({
    where: {
      conversationId,
      deletedAt: null,
      ...(validAfter ? { createdAt: { gt: validAfter } } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: validAfter ? 100 : 80,
    include: {
      sender: {
        select: { id: true, firstName: true, lastName: true, avatarUrl: true },
      },
      replyTo: {
        select: {
          id: true,
          body: true,
          sender: { select: { id: true, firstName: true, lastName: true } },
        },
      },
    },
  });

  // Mark conversation as read now
  await prisma.chatMember.update({
    where: { conversationId_employeeId: { conversationId, employeeId } },
    data: { lastReadAt: new Date() },
  });

  const messages = rawMessages.map((m) => ({
    id: m.id,
    senderId: m.senderEmployeeId,
    senderName: `${m.sender.firstName} ${m.sender.lastName}`.trim(),
    senderAvatarUrl: m.sender.avatarUrl ?? null,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    isMine: m.senderEmployeeId === employeeId,
    replyTo: m.replyTo
      ? {
          id: m.replyTo.id,
          senderName:
            m.replyTo.sender.id === employeeId
              ? "You"
              : `${m.replyTo.sender.firstName} ${m.replyTo.sender.lastName}`.trim(),
          body: m.replyTo.body,
        }
      : null,
  }));

  return { ok: true as const, messages };
}

export async function sendConversationMessage(
  employeeId: string,
  conversationId: string,
  input: { body: string; replyToId?: string | null },
) {
  const body = input.body.trim();
  if (!body) {
    throw new Error("Message cannot be empty.");
  }
  if (body.length > 4000) {
    throw new Error("Message is too long (max 4,000 characters).");
  }

  const membership = await prisma.chatMember.findUnique({
    where: { conversationId_employeeId: { conversationId, employeeId } },
    include: {
      conversation: {
        select: { id: true, type: true, name: true },
      },
      employee: {
        select: { id: true, firstName: true, lastName: true, avatarUrl: true },
      },
    },
  });

  if (!membership) {
    throw new Error("You are not a member of this conversation.");
  }

  const senderName = `${membership.employee.firstName} ${membership.employee.lastName}`.trim();
  const preview = body.length > 100 ? `${body.slice(0, 97)}...` : body;
  const now = new Date();

  const created = await prisma.$transaction(async (tx) => {
    const msg = await tx.chatMessage.create({
      data: {
        conversationId,
        senderEmployeeId: employeeId,
        body,
        replyToId: input.replyToId || null,
      },
      include: {
        replyTo: {
          select: {
            id: true,
            body: true,
            sender: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
    });

    await tx.chatConversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: now,
        lastMessagePreview: preview,
        lastMessageSenderName: senderName,
      },
    });

    await tx.chatMember.update({
      where: { conversationId_employeeId: { conversationId, employeeId } },
      data: { lastReadAt: now },
    });

    return msg;
  });

  // Fire best-effort FCM push alerts to other members (cap at 40 recipients per send for serverless speed)
  const otherMembers = await prisma.chatMember.findMany({
    where: {
      conversationId,
      employeeId: { not: employeeId },
    },
    select: { employeeId: true },
    take: 40,
  });

  if (otherMembers.length > 0) {
    const pushTitle =
      membership.conversation.type === "CHANNEL"
        ? `#${membership.conversation.name}`
        : senderName;
    const pushBody =
      membership.conversation.type === "CHANNEL" ? `${senderName}: ${preview}` : preview;

    void Promise.allSettled(
      otherMembers.map((m) =>
        sendEmployeePushNotification(m.employeeId, {
          title: pushTitle,
          body: pushBody,
          data: {
            type: "CHAT_MESSAGE",
            conversationId,
            conversationType: membership.conversation.type,
          },
        }),
      ),
    );
  }

  return {
    id: created.id,
    senderId: employeeId,
    senderName,
    senderAvatarUrl: membership.employee.avatarUrl ?? null,
    body: created.body,
    createdAt: created.createdAt.toISOString(),
    isMine: true,
    replyTo: created.replyTo
      ? {
          id: created.replyTo.id,
          senderName:
            created.replyTo.sender.id === employeeId
              ? "You"
              : `${created.replyTo.sender.firstName} ${created.replyTo.sender.lastName}`.trim(),
          body: created.replyTo.body,
        }
      : null,
  };
}
