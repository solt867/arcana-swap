import React from 'react';
import { COLOR_LABELS_JA, type Card, type CardColor } from '../engine';

export function ColorEmblem({
  color,
  className = 'arcana-emblem',
}: {
  color: CardColor;
  className?: string;
}) {
  switch (color) {
    case 'red':
      // 炎の紋章
      return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12.7 2.2c.3 3.4-2.5 5-2.5 8.1 0 1.5 1 2.7 2.3 2.7 1.8 0 2.7-1.6 2.8-3.6 2.3 1.7 3.7 4.3 3.7 7 0 3.7-3 6.4-7 6.4s-7-2.8-7-6.5c0-4.3 2.7-7.7 7.7-14.1Z" />
        </svg>
      );
    case 'blue':
      // 水の紋章
      return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2.3C8.5 7.4 5.5 11 5.5 14.7 5.5 18.7 8.4 21.7 12 21.7s6.5-3 6.5-7c0-3.7-3-7.3-6.5-12.4Zm-1.4 15.6c-1.7-.4-2.8-1.8-2.8-3.6 0-.5.4-.9.9-.9s.9.4.9.9c0 1 .6 1.7 1.5 1.9.5.1.8.6.7 1.1-.1.4-.6.7-1.2.6Z" />
        </svg>
      );
    case 'green':
      // 葉/風の紋章
      return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M20.2 3.8C12.3 4.2 6.1 8 4.4 15.6c-.3 1.4-.1 2.9.6 4.1 1.4-2.4 3.9-4.5 7.1-6-2.5 2-4.6 4.3-5.6 6.7 1.5.5 3.2.5 4.8.1 6.7-1.8 9.6-7.6 8.9-16.7Z" />
        </svg>
      );
    case 'yellow':
      // 星/雷の紋章
      return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2 14.9 9.1 22 12l-7.1 2.9L12 22l-2.9-7.1L2 12l7.1-2.9L12 2Z" />
        </svg>
      );
    case 'colorless':
      // 無色の紋章（空環）
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <circle cx="12" cy="12" r="7.5" />
          <polygon points="12,7 16,12 12,17 8,12" fill="currentColor" stroke="none" opacity="0.7" />
        </svg>
      );
  }
}

export interface ArcanaCardProps {
  /** null の場合は必ず伏せ札（裏面）を描画し、カード情報は一切DOMに出さない */
  card: Card | null;
  size?: 'md' | 'sm';
  orderBadge?: string;
  selected?: boolean;
  isNew?: boolean;
  isStrongest?: boolean;
  isCarried?: boolean;
  animation?: 'none' | 'reveal' | 'swap';
  onClick?: () => void;
}

export const ArcanaCard: React.FC<ArcanaCardProps> = ({
  card,
  size = 'md',
  orderBadge,
  selected = false,
  isNew = false,
  isStrongest = false,
  isCarried = false,
  animation = 'none',
  onClick,
}) => {
  const sizeClass = size === 'sm' ? 'arcana-card-sm' : '';
  const animClass =
    animation === 'reveal'
      ? 'anim-reveal'
      : animation === 'swap'
        ? 'anim-swap'
        : '';

  // 相手の伏せ札：カード情報を一切DOM/ARIA/alt/data属性に出さない
  if (card === null) {
    return (
      <div
        className={`arcana-card card-back ${sizeClass} ${animClass}`}
        role="img"
        aria-label="伏せ札"
      >
        <div className="arcana-card-inner-frame" />
        {orderBadge && <span className="arcana-order-pill">{orderBadge}</span>}
        <svg
          className="card-back-crest"
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="24" cy="24" r="18" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
          <polygon
            points="24,6 31,17 42,24 31,31 24,42 17,31 6,24 17,17"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="rgba(200,164,93,0.12)"
          />
          <circle cx="24" cy="24" r="4.2" fill="currentColor" />
        </svg>
      </div>
    );
  }

  const interactiveClass = onClick ? 'arcana-card-interactive' : '';
  const selectedClass = selected ? 'arcana-card-selected' : '';
  const newClass = isNew ? 'arcana-card-new' : '';
  const strongestClass = isStrongest ? 'arcana-card-strongest' : '';
  const colorJa = COLOR_LABELS_JA[card.color];

  const content = (
    <>
      <div className="arcana-card-inner-frame" />
      {orderBadge && <span className="arcana-order-pill">{orderBadge}</span>}
      {isNew && <span className="arcana-new-pill">NEW</span>}
      {isCarried && !orderBadge && <span className="arcana-carry-pill">持越</span>}
      <div className="arcana-corner">
        <ColorEmblem color={card.color} />
        {!orderBadge && !isNew && !isCarried && (
          <span className="arcana-color-tag">{colorJa}</span>
        )}
      </div>
      <div className="arcana-number">{card.number}</div>
      <div className="arcana-corner arcana-corner-bottom">
        {(orderBadge || isNew || isCarried) && (
          <span className="arcana-color-tag">{colorJa}</span>
        )}
        <ColorEmblem color={card.color} />
      </div>
    </>
  );

  const cls = `arcana-card card-${card.color} ${sizeClass} ${interactiveClass} ${selectedClass} ${newClass} ${strongestClass} ${animClass}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cls}
        aria-label={`${colorJa}の${card.number}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={cls} role="img" aria-label={`${colorJa}の${card.number}`}>
      {content}
    </div>
  );
};
