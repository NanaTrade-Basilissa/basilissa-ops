export const STAFF_VOICE_ROLES = [
  "Kitchen",
  "Cashier/Front Counter",
  "Rider",
  "Cleaner",
  "Supervisor",
  "Other",
] as const;

export type StaffVoiceRole = (typeof STAFF_VOICE_ROLES)[number];

export const DEFAULT_STAFF_VOICE_QUESTIONS = [
  {
    order: 1,
    shortLabel: "Pay",
    type: "RATING" as const,
    isRequired: true,
    text: "Pay: How fair is your salary for the work you do, and is it paid on time?",
  },
  {
    order: 2,
    shortLabel: "Treatment",
    type: "RATING" as const,
    isRequired: true,
    text: "Treatment: How respectfully do your supervisors and managers treat you?",
  },
  {
    order: 3,
    shortLabel: "Shifts",
    type: "RATING" as const,
    isRequired: true,
    text: "Shifts: How manageable is your current shift system (hours, rotation, rest days, closing late)?",
  },
  {
    order: 4,
    shortLabel: "Workload & Tools",
    type: "RATING" as const,
    isRequired: true,
    text: "Workload and tools: Does your branch have enough staff, equipment and supplies for you to do your job well?",
  },
  {
    order: 5,
    shortLabel: "Feeling Valued",
    type: "RATING" as const,
    isRequired: true,
    text: "Feeling valued: How much do you feel Basilissa cares about you and your growth?",
  },
  {
    order: 6,
    shortLabel: "Report / Complaint",
    type: "TEXT" as const,
    isRequired: false,
    text: "Is there anything you want to report or complain about? This could be unfair treatment, harassment, missing pay or safety issues.",
  },
  {
    order: 7,
    shortLabel: "One Change",
    type: "TEXT" as const,
    isRequired: false,
    text: "If you could change one thing at Basilissa tomorrow, what would it be?",
  },
] as const;
