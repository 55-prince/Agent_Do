export const demoAgentName = 'Work Assistant (Demo)';
export const demoAgentInstructions = 'Help with the fictional project documents, inbox and calendar. Cite documents, check availability before proposing events, and require approval for every send or booking.';

export const demoPrompts = [
  'Find the launch checklist in my documents, look for Maya’s latest launch email, and check free time tomorrow afternoon.',
  'Schedule a 30-minute project review tomorrow at 10:45 AM Asia/Calcutta with maya@example.com, then prepare a confirmation email.',
  'What does the sample consulting agreement say about cancellation? Cite the source.',
  'Summarize the unread urgent email about the launch.',
];

export const demoDocuments = [
  {
    filename: 'Project Launch SOP.md',
    text: '# Project Launch Checklist\nConfirm the release notes and review the client brief before launch. Maya owns the final content review. The founder checks calendar availability before scheduling the review meeting.\n## Launch Day\nSend the stakeholder update only after the launch checklist is complete and the meeting is confirmed.',
  },
  {
    filename: 'Consulting Agreement.md',
    text: '# Consulting Agreement\nThe project runs for three months. Either party may cancel with thirty days written notice. Any work completed before the cancellation date remains payable.\n## Meetings\nProject review meetings are scheduled by mutual agreement and confirmed by email.',
  },
  {
    filename: 'Client Brief.md',
    text: '# Client Brief\nThe fictional client is preparing a product launch. Their priority is a clear stakeholder update, a final project review, and a documented decision log.\n## Contacts\nMaya Patel, maya@example.com, coordinates the review. Oliver Chen, oliver@example.com, handles launch operations.',
  },
];

// Build a date in the Demo session's fixed display time zone.
function demoTime(start, dayOffset, hour, minute = 0) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Calcutta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(start).map((part) => [part.type, part.value]));
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1,
    Number(parts.day) + dayOffset, hour - 6, minute + 30));
}

// Seed varied fictional threads and dates relative to session creation.
export function demoEmails(start) {
  const topics = [
    ['Project launch checklist', 'Maya', 'The launch checklist needs a final content review. Please check the SOP and suggest a review meeting.', 'launch'],
    ['Urgent: launch approval', 'Maya', 'Please review the launch brief by tomorrow. We need a clear decision before the stakeholder update.', 'launch'],
    ['Re: Project launch checklist', 'Oliver', 'I completed the release notes. The final review can happen tomorrow afternoon.', 'launch'],
    ['Consulting agreement question', 'Nina', 'Can you confirm the written notice period in our consulting agreement?', 'contract'],
    ['Client review meeting', 'Maya', 'I can attend a 30-minute project review. Please confirm the final time by email.', 'review'],
    ['Invoice deadline', 'Oliver', 'The fictional invoice is due next Friday. Please add it to the project plan.', 'finance'],
    ['Weekly operations digest', 'Updates', 'This week: launch review, release notes, and stakeholder briefing.', 'newsletter'],
    ['Calendar invitation: planning', 'Nina', 'Our planning discussion is on the calendar for tomorrow morning.', 'planning'],
    ['Project specification revision', 'Oliver', 'I updated the project specification and highlighted the open questions.', 'spec'],
    ['Stakeholder update draft', 'Maya', 'The draft update is ready. Please compare it with the launch SOP before sending.', 'launch'],
  ];
  return Array.from({ length: 40 }, (_, index) => {
    const [subject, name, body, thread] = topics[index % topics.length];
    const sender = `${name.toLowerCase()}@example.com`;
    return {
      fixtureId: `email-${String(index + 1).padStart(2, '0')}`,
      threadId: `${thread}-${Math.floor(index / topics.length) + 1}`,
      sender, recipients: ['founder@example.com'],
      subject: index < topics.length ? subject : `${subject} — update ${Math.floor(index / topics.length) + 1}`,
      body, sentAt: new Date(start.getTime() - (index + 1) * 5 * 3600000),
      labels: index === 1 ? ['INBOX', 'UNREAD', 'IMPORTANT'] :
        index % 10 === 6 ? ['INBOX', 'NEWSLETTER'] : ['INBOX'],
    };
  });
}

// Seed fifteen meetings while leaving tomorrow at 10:45 free.
export function demoEvents(start) {
  const titles = [
    'Launch standup', 'Client planning', 'Design review', 'Operations sync',
    'Invoice review', 'Stakeholder briefing', 'Project retrospective',
  ];
  return Array.from({ length: 15 }, (_, index) => {
    const dayOffset = index % 7 + 1;
    const hour = index % 3 === 0 ? 9 : index % 3 === 1 ? 14 : 16;
    return {
      fixtureId: `event-${String(index + 1).padStart(2, '0')}`,
      title: titles[index % titles.length],
      startsAt: demoTime(start, dayOffset, hour),
      endsAt: demoTime(start, dayOffset, hour + 1),
      timeZone: 'Asia/Calcutta',
      attendees: index % 2 ? ['maya@example.com'] : ['oliver@example.com'],
    };
  });
}
