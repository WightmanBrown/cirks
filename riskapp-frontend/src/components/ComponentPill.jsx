// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/ComponentPill.jsx — two small ways of drawing a PPITF component
// (people, process, policies & documents, technology, facility):
//   ComponentPill — a component's name in a pill of its type's colour, with
//                   optional status dot, action button and remove button.
//                   Used by: pages/RiskDetailPage.jsx.
//   TypeBadge     — THE way to show a component's type (CLAUDE.md: never print
//                   a component type as plain text). Used by many pages and
//                   components: RiskControlsDiagram, DeliveryPatternsSection,
//                   SystemPatternsPage, SystemDetailPage, ActionRollUpPage,
//                   SystemCreateWizard, RiskDetailPage, ArchitecturePages,
//                   SecuritySolutionDetailPage, SecuritySolutionWizard,
//                   FindingsPage.
// Colours are CSS tokens from utils/componentColors.js. No API calls.
import { getComponentColor } from '../utils/componentColors';
import { componentTypeLabel, componentTypeShort } from '../utils/componentTypes';
import styles from './ComponentPill.module.css';

// Component status -> colour of the status dot. Anything else is "unknown".
const STATUS_COLOR = {
  operational:    'var(--state-operational)',
  degraded:       'var(--state-degraded)',
  planned:        'var(--state-planned)',
  decommissioned: 'var(--state-decommissioned)',
  unknown:        'var(--state-unknown)',
};

/**
 * Shared PPITF component pill — solid or subtle variant.
 *
 * solid:  full type-color background (matches graph nodes)
 * subtle: translucent bg + type-color border (non-highlighted state)
 *
 * Props: component ({ name, component_type, status }), variant, showStatus
 * (draws the status dot from component.status), onAction + actionLabel (a
 * small button, default "Mark"), onRemove (an × button), onClick (makes the
 * whole pill a keyboard-usable button), title, className. The inner buttons
 * stop the click reaching the pill's own onClick.
 */
export function ComponentPill({
  component,
  variant = 'solid',
  showStatus = false,
  onRemove,
  onAction,
  actionLabel,
  onClick,
  title,
  className = '',
}) {
  const { bg, border, text } = getComponentColor(component.component_type);

  const style = variant === 'solid'
    ? { background: bg, borderColor: border, color: text }
    // Meant as the type colour at ~15% opacity ("26" is hex alpha). But `bg` is
    // a CSS variable, so this produces "var(--ppitf-…)26", which the browser
    // rejects: the subtle pill gets no background at all. See the bug list.
    : { background: `${bg}26`, borderColor: border, color: 'var(--text-secondary)' };

  return (
    <span
      className={`${styles.pill} ${styles[variant]} ${onClick ? styles.clickable : ''} ${className}`}
      style={style}
      onClick={onClick}
      title={title}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(e); } : undefined}
    >
      {showStatus && (
        <span
          className={styles.statusDot}
          style={{ background: STATUS_COLOR[component.status] ?? 'var(--state-unknown)' }}
          title={component.status}
        />
      )}
      <span className={styles.name}>{component.name}</span>
      {onAction && (
        <button
          type="button"
          className={styles.actionBtn}
          style={{ borderColor: border, color: variant === 'solid' ? text : 'var(--text-muted)' }}
          onClick={(e) => { e.stopPropagation(); onAction(); }}
          aria-label={`${actionLabel || 'Action'}: ${component.name}`}
        >
          {actionLabel || 'Mark'}
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          className={styles.removeBtn}
          onClick={(e) => { e.stopPropagation(); onRemove(); }}
          aria-label={`Remove ${component.name}`}
          title="Remove"
        >×</button>
      )}
    </span>
  );
}

/**
 * THE way to show a component's type, in the PPITF colours (styles/globals.css,
 * --ppitf-*), so a type reads the same on every page.
 *
 * badge (default): a filled chip, for a heading or a group.
 * text:            the type word in its colour, beside a component's name.
 * `label` long gives "Policies & documents"; short (default) gives "document".
 * `small` makes the filled badge smaller. `type` is a component_type value.
 */
export function TypeBadge({ type, small = false, variant = 'badge', label = 'short', className = '' }) {
  const { bg, text } = getComponentColor(type);
  const word = label === 'long' ? componentTypeLabel(type) : componentTypeShort(type);
  if (variant === 'text') {
    return <span className={`${styles.typeText} ${className}`} style={{ color: bg }}>{word}</span>;
  }
  return (
    <span
      className={`${styles.typeBadge} ${small ? styles.typeBadgeSmall : ''} ${className}`}
      style={{ background: bg, color: text }}
    >
      {word}
    </span>
  );
}
