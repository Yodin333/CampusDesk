import { h } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openModal } from '../lib/modal.js';

/**
 * Note templates. They are plain Markdown so the editor stays the single
 * source of truth — nothing is rendered into the database as HTML.
 */
export const NOTE_TEMPLATES = [
  {
    id: 'blank',
    icon: 'file-text',
    name: 'Blank note',
    description: 'Start with a clean page.',
    title: '',
    folder: 'General',
    tags: [],
    color: 'default',
    content: '',
  },
  {
    id: 'lecture',
    icon: 'graduation',
    name: 'Lecture notes',
    description: 'Topic, key ideas and questions to follow up.',
    title: 'Lecture — ',
    folder: 'Study',
    tags: ['lecture'],
    color: 'blue',
    content: `# Topic\n\n**Course:** \n**Date:** \n**Lecturer:** \n\n## Key ideas\n\n- \n- \n- \n\n## Definitions\n\n| Term | Meaning |\n| --- | --- |\n|  |  |\n\n## Questions to follow up\n\n- [ ] \n\n## Summary\n\n`,
  },
  {
    id: 'meeting',
    icon: 'coffee',
    name: 'Meeting notes',
    description: 'Attendees, decisions and action items.',
    title: 'Meeting — ',
    folder: 'General',
    tags: ['meeting'],
    color: 'violet',
    content: `# Meeting\n\n**Date:** \n**Attendees:** \n\n## Agenda\n\n1. \n2. \n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] \n- [ ] \n\n## Notes\n\n`,
  },
  {
    id: 'weekly',
    icon: 'calendar-days',
    name: 'Weekly review',
    description: 'What moved, what slipped, what comes next.',
    title: 'Weekly review — ',
    folder: 'Reviews',
    tags: ['review'],
    color: 'green',
    content: `# Weekly review\n\n## Wins\n\n- \n\n## What slipped\n\n- \n\n## Lessons\n\n- \n\n## Next week\n\n- [ ] \n- [ ] \n\n## Money check\n\n- Spent: \n- Saved: \n`,
  },
  {
    id: 'reading',
    icon: 'book',
    name: 'Reading notes',
    description: 'Capture quotes and what you actually think.',
    title: 'Reading — ',
    folder: 'Reading',
    tags: ['reading'],
    color: 'amber',
    content: `# Book / article\n\n**Author:** \n**Finished:** \n\n## Big idea\n\n\n## Quotes\n\n> \n\n## My take\n\n\n## Related\n\n- [[ ]] \n`,
  },
  {
    id: 'project',
    icon: 'target',
    name: 'Project brief',
    description: 'Scope, milestones and the definition of done.',
    title: 'Project — ',
    folder: 'Projects',
    tags: ['project'],
    color: 'rose',
    content: `# Project\n\n## Why\n\n\n## Scope\n\n**In:** \n\n**Out:** \n\n## Milestones\n\n- [ ] \n- [ ] \n- [ ] \n\n## Definition of done\n\n\n## Links\n\n- \n`,
  },
  {
    id: 'journal',
    icon: 'heart',
    name: 'Daily journal',
    description: 'A few honest lines about the day.',
    title: 'Journal — ',
    folder: 'Journal',
    tags: ['journal'],
    color: 'slate',
    content: `# Today\n\n## Three good things\n\n1. \n2. \n3. \n\n## What felt hard\n\n\n## One thing for tomorrow\n\n- [ ] \n`,
  },
];

/**
 * Show the template picker. Resolves with a template object, or null when the
 * dialog is dismissed without a choice.
 */
export function openTemplateDialog() {
  return new Promise((resolve) => {
    let chosen = null;
    const grid = h('div', { class: 'template-grid' });

    for (const template of NOTE_TEMPLATES) {
      grid.appendChild(
        h(
          'button',
          {
            class: 'template-card',
            type: 'button',
            onclick: () => {
              chosen = template;
              modal.close();
            },
          },
          h('span', { class: 'template-card__icon' }, icon(template.icon, 'icon')),
          h('span', { class: 'template-card__name' }, template.name),
          h('span', { class: 'template-card__text' }, template.description)
        )
      );
    }

    const modal = openModal({
      title: 'Start from a template',
      subtitle: 'A little structure makes the first line easier.',
      size: 'md',
      body: grid,
      footer: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel')],
      onClose: () => resolve(chosen),
    });
  });
}
