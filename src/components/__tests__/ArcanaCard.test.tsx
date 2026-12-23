import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ArcanaCard } from '../ArcanaCard';
import { createCard } from '../../engine';

describe('ArcanaCard DOM Anti-Leak & 30-Card Display', () => {
  it('renders only generic card-back aria-label when card is null', () => {
    const { container } = render(<ArcanaCard card={null} orderBadge="3rd" />);
    const html = container.innerHTML;
    expect(html).toContain('aria-label="伏せ札"');
    for (const color of [
      'red',
      'blue',
      'green',
      'yellow',
      'colorless',
      '赤',
      '青',
      '緑',
      '黄',
      '無',
    ]) {
      expect(html).not.toContain(color);
    }
  });

  it('renders colored card emblem, label, and number when revealed', () => {
    const { container } = render(
      <ArcanaCard card={createCard('red', 7)} orderBadge="1st" />,
    );
    expect(container.innerHTML).toContain('aria-label="赤の7"');
    expect(container.textContent).toContain('赤');
    expect(container.textContent).toContain('7');
  });

  it('renders colorless 0/8 card with NEW badge cleanly', () => {
    const { container } = render(
      <ArcanaCard card={createCard('colorless', 8)} isNew />,
    );
    expect(container.innerHTML).toContain('aria-label="無の8"');
    expect(container.textContent).toContain('8');
    expect(container.textContent).toContain('NEW');
  });
});
