import { Check, Minus } from 'lucide-react';
import './GrabTickPicker.css';

// Tick buttons for the GrabFood Daily Entry: tap an item or add-on to tick it,
// tap again for 2, 3...; the minus button takes one away. Keys are
// 'item:<id>' and 'addon:<id>', the same as the entry form builds its request from.
const CATEGORY_LABEL = { BBQ: 'BBQ burgers', PREMIUM: 'Premium burgers', PLATTERS: 'Platters', SIDES: 'Sides', DRINKS: 'Drinks' };
const CATEGORY_ORDER = ['BBQ', 'PREMIUM', 'PLATTERS', 'SIDES', 'DRINKS'];

function Chip({ label, count, onAdd, onRemove }) {
  const on = count > 0;
  return (
    <div className={`gt-chip${on ? ' on' : ''}`}>
      <button type="button" className="gt-main" aria-pressed={on} onClick={onAdd}>
        {on && <Check size={14} aria-hidden="true" />}
        <span>{label}</span>
        {count > 1 && <b className="gt-count">×{count}</b>}
      </button>
      {on && (
        <button type="button" className="gt-minus" onClick={onRemove} aria-label={`Remove one ${label}`}>
          <Minus size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default function GrabTickPicker({ menu = [], addons = [], qty = {}, onChange }) {
  const cats = [
    ...CATEGORY_ORDER.filter(c => menu.some(m => m.category === c)),
    ...[...new Set(menu.map(m => m.category).filter(c => c && !CATEGORY_ORDER.includes(c)))],
  ];
  return (
    <div className="gt-picker">
      <div className="gt-group">
        <div className="gt-title">Add-ons</div>
        <div className="gt-chips">
          {addons.map(a => {
            const key = `addon:${a.id}`;
            return <Chip key={key} label={a.name} count={qty[key] || 0} onAdd={() => onChange(key, 1)} onRemove={() => onChange(key, -1)} />;
          })}
        </div>
      </div>
      {cats.map(cat => (
        <div className="gt-group" key={cat}>
          <div className="gt-title">{CATEGORY_LABEL[cat] || cat}</div>
          <div className="gt-chips">
            {menu.filter(m => m.category === cat).map(m => {
              const key = `item:${m.id}`;
              return <Chip key={key} label={m.name} count={qty[key] || 0} onAdd={() => onChange(key, 1)} onRemove={() => onChange(key, -1)} />;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
