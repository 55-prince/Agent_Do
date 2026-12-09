export const fiction = [
  { key: 'harbor', name: 'Harbor Studio', person: 'Maya Chen', address: 'maya@harbor.example', subject: 'Harbor launch review', notes: [
    'Could we review the Harbor launch next Tuesday? Please check a 30-minute slot and send an agenda after booking.',
    'The approved launch scope covers the landing page and welcome email. Analytics instrumentation is a separate change request.',
    'I can prepare the accessibility findings for our review. Please include a decision on the final handoff date.',
    'One correction: the draft email says Friday, but the approved project checklist sets the handoff for the next business day after sign-off.',
  ] },
  { key: 'atlas', name: 'Atlas Workshop', person: 'Jordan Lee', address: 'jordan@atlas.example', subject: 'Atlas proposal and deadline', notes: [
    'Please confirm whether the discovery workshop is still due by Thursday.', 'The proposal includes two discovery sessions and a written summary.',
    'Can we add stakeholder interviews? We need a scope decision before sending the proposal.', 'Please keep the schedule provisional until the Atlas team signs off.',
  ] },
  { key: 'cedar', name: 'Cedar Team', person: 'Riley Morris', address: 'riley@cedar.example', subject: 'Urgent request: Cedar handoff', notes: [
    'URGENT: The handoff checklist is missing the QA owner. Who can confirm it?', 'I emailed the updated acceptance checklist at 09:00.',
    'Please prioritize the login and checkout scenarios. Analytics can follow next week.', 'I can join a fifteen-minute review if the calendar has room.',
  ] },
  { key: 'ops', name: 'Studio Ops', person: 'Sam Rivera', address: 'sam@studio.example', subject: 'Monthly operations checklist', notes: [
    'Remember to reconcile the project tracker before publishing the report.', 'Use the private Studio Ops checklist for the reporting steps.',
    'The report requires an owner and a date for each open item.', 'Can we move the internal review to avoid the overlap on Monday?',
  ] },
  { key: 'north', name: 'Northwind Design', person: 'Avery Singh', address: 'avery@northwind.example', subject: 'Invitation: Northwind review', notes: [
    'Please hold a slot for Northwind design feedback.', 'We can meet in the afternoon if morning is already booked.',
    'Plan for two topics: naming and visual accessibility.', 'Do not send the draft brief before the design lead confirms it is ready.',
  ] },
  { key: 'press', name: 'Studio Dispatch', person: 'Studio Dispatch', address: 'news@dispatch.example', subject: 'Studio Dispatch newsletter', notes: [
    'This week: accessibility office hours and a typography reading list.', 'Friday edition: a guide to concise async project updates.',
    'Monday edition: four questions for your next discovery session.', 'Latest edition: a calendar guide for focused work blocks.',
  ] },
  { key: 'finance', name: 'Papertrail', person: 'Nico Vale', address: 'nico@papertrail.example', subject: 'Papertrail milestone', notes: [
    'The fictional invoice milestone follows acceptance of the first draft.', 'Please confirm the acceptance date from the project brief.',
    'The first draft is ready for review. The second milestone is still pending.', 'The client asked for a short recap of the agreed payment milestone.',
  ] },
  { key: 'field', name: 'Field Notes', person: 'Kai Flores', address: 'kai@field.example', subject: 'Research interviews', notes: [
    'Two interviews are confirmed; one is still tentative.', 'Do you have twenty minutes tomorrow to review the recording notes?',
    'Keep the agenda focused on onboarding friction.', 'Please send a reminder after the research call is confirmed.',
  ] },
  { key: 'orbit', name: 'Orbit Lab', person: 'Jules Park', address: 'jules@orbit.example', subject: 'Orbit QA and scheduling', notes: [
    'The QA session conflicts with a studio planning meeting.', 'Please check for a free hour later this week.',
    'The highest priority test covers export and undo.', 'The updated brief lists three acceptance criteria.',
  ] },
  { key: 'spruce', name: 'Spruce Collective', person: 'Laurie Ellis', address: 'laurie@spruce.example', subject: 'Spruce kickoff', notes: [
    'Can we book a kickoff and follow up with the agenda?', 'Suggested attendees are the project sponsor and the designer.',
    'The final one-page plan is due after kickoff.', 'A meeting confirmation should include the local time zone.',
  ] },
] as const;

export const sampleDocuments = [
  { key: 'harbor-brief', name: 'Harbor launch brief.md', content: `# Harbor launch brief\n\n## Approved scope\nThe Harbor launch includes a responsive landing page and one welcome email. Analytics instrumentation is outside the agreed scope and requires a separate change request.\n\n## Review and handoff\nSchedule a 30-minute launch review with Maya Chen. Review accessibility findings, check the welcome email, and agree the handoff date. The files are due on the next business day after written sign-off.\n\n## Acceptance\nCheck mobile navigation, keyboard focus, accessible contrast, and the welcome-email preview before the team signs off.\n` },
  { key: 'studio-checklist', name: 'Studio operations checklist.md', content: `# Studio operations checklist\n\n## Monthly reporting\nReconcile the project tracker before publishing. Each open item needs a named owner and a target date. Surface unresolved blockers in the weekly review.\n\n## Meeting preparation\nCheck calendar availability. Share the agenda only after the booking is confirmed. Keep proposed attendees visible at approval.\n` },
  { key: 'atlas-proposal', name: 'Atlas workshop proposal.md', content: `# Atlas workshop proposal\n\n## Included services\nTwo discovery workshops and one written summary are included. Stakeholder interviews require a separate written scope change.\n\n## Delivery\nThe initial workshop is due Thursday, subject to Atlas confirming the date. The summary is due two business days after the second workshop.\n` },
] as const;

export const sampleEvents = [
  ['Studio planning', 0, 9, 60], ['Cedar QA review', 0, 9, 30], ['Focus block', 0, 14, 90],
  ['Northwind review', 1, 10, 45], ['Operations review', 1, 13, 60], ['Field Notes check-in', 1, 15, 30],
  ['Atlas prep', 2, 9, 45], ['Studio lunch', 2, 12, 60], ['Orbit QA', 2, 15, 60],
  ['Portfolio review', 3, 10, 30], ['Spruce kickoff prep', 3, 11, 45], ['Project wrap', 4, 13, 60],
  ['Papertrail check-in', 5, 10, 30], ['Deep work', 6, 14, 120], ['Team retrospective', 7, 11, 45],
] as const;
