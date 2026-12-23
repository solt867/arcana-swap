import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ArcanaCard } from '../ArcanaCard';
import { createCard } from '../../engine';

describe('ArcanaCard DOM Anti-Leak', () => {
  it('renders only generic card-back aria-label when card is null', () => {
    const { container } = render(<ArcanaCard card={null} orderBadge="3rd" />);
    const html = container.innerHTML;
    expect(html).toContain('aria-label="伏せ札"');
    // Must not contain any color name or card ID
    for (const color of ['red', 'blue', 'green', 'yellow', 'white', '赤', '青', '緑', '黄', '白']) {
      expect(html).not.toContain(color);
    }
  });

  it('renders color emblem, label, and number when card is revealed', () => {
    const { container } = render(
      <ArcanaCard card={createCard('red', 9)} orderBadge="1st" />,
    );
    expect(container.innerHTML).toContain('aria-label="赤の9"');
    expect(container.textContent).toContain('赤');
    expect(container.textContent).toContain('9');
  });
});
