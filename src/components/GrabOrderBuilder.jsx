import { useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { addItemLine, changeLineQty, changeLineAddon, duplicateLine } from '../utils/grabOrder';
import './GrabOrderBuilder.css';

// GrabFood entry: tap a burger to add it, then tick the add-ons it had. Each burger line shows
// only the add-ons that burger allows (from Add-ons CRM); "Show all add-ons" is the fallback.
const CATEGORY_LABEL = { BBQ: 'BBQ burgers', PREMIUM: 'Premium burgers', PLATTERS: 'Platters', SIDES: 'Sides', DRINKS: 'Drinks' };
const CATEGORY_ORDER = ['BBQ', 'PREMIUM', 'PLATTERS', 'SIDES', 'DRINKS'];
const sameId = (a, b) => String(a) === String(b);

function AddonChip({ label, count, onAdd, onRemove }) {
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

function Line({ line, item, addons, itemAddons, onChange }) {
  const [showAll, setShowAll] = useState(false);
  const allowedIds = itemAddons[item?.id] || [];
  const allowed = addons.filter(a => allowedIds.some(id => sameId(id, a.id)));
  const shown = showAll ? addons : allowed;
  const name = item?.name || line.itemId;
  return (
    <div className="gl-line" data-testid="grab-line">
      <div className="gl-head">
        <strong>{name}</strong>
        <div className="gl-qty">
          <button type="button" aria-label={`One less ${name}`} onClick={() => onChange(ls => changeLineQty(ls, line.id, -1))}><Minus size={14} /></button>
          <span aria-label={`${name} quantity`}>×{line.qty}</span>
          <button type="button" aria-label={`One more ${name}`} onClick={() => onChange(ls => changeLineQty(ls, line.id, 1))}><Plus size={14} /></button>
          <button type="button" className="gl-x" aria-label={`Remove ${name}`} onClick={() => onChange(ls => ls.filter(l => l.id !== line.id))}><X size={14} /></button>
        </div>
      </div>
      <div className="gt-title">Add-ons on this {name}{allowed.length === 0 && !showAll ? ' (none set for it)' : ''}</div>
      <div className="gt-chips">
        {shown.map(a => (
          <AddonChip key={a.id} label={a.name} count={line.addons[a.id] || 0}
            onAdd={() => onChange(ls => changeLineAddon(ls, line.id, a.id, 1))}
            onRemove={() => onChange(ls => changeLineAddon(ls, line.id, a.id, -1))} />
        ))}
      </div>
      <div className="gl-actions">
        <button type="button" className="gl-link" onClick={() => setShowAll(s => !s)}>{showAll ? 'Only this item\'s add-ons' : 'Show all add-ons'}</button>
        {line.qty > 1 && <span className="gl-note">Add-ons count for each of the {line.qty}. Use "another {name}" for a different mix.</span>}
        <button type="button" className="gl-link" onClick={() => onChange(ls => duplicateLine(ls, line.id))}>+ Another {name} with different add-ons</button>
      </div>
    </div>
  );
}

export default function GrabOrderBuilder({ menu = [], addons = [], itemAddons = {}, lines = [], onChange }) {
  const cats = [
    ...CATEGORY_ORDER.filter(c => menu.some(m => m.category === c)),
    ...[...new Set(menu.map(m => m.category).filter(c => c && !CATEGORY_ORDER.includes(c)))],
  ];
  const countFor = (itemId) => lines.filter(l => sameId(l.itemId, itemId)).reduce((s, l) => s + l.qty, 0);
  return (
    <div className="gt-picker">
      <div className="gt-group">
        <div className="gt-title">1. Tap what was ordered</div>
        {cats.map(cat => (
          <div key={cat} style={{ marginBottom: 8 }}>
            <div className="gt-sub">{CATEGORY_LABEL[cat] || cat}</div>
            <div className="gt-chips">
              {menu.filter(m => m.category === cat).map(m => {
                const n = countFor(m.id);
                return (
                  <div key={m.id} className={`gt-chip${n > 0 ? ' on' : ''}`}>
                    <button type="button" className="gt-main" aria-pressed={n > 0} onClick={() => onChange(ls => addItemLine(ls, m.id))}>
                      {n > 0 && <Check size={14} aria-hidden="true" />}
                      <span>{m.name}</span>
                      {n > 1 && <b className="gt-count">×{n}</b>}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {lines.length > 0 && (
        <div className="gt-group">
          <div className="gt-title">2. Tick the add-ons for each one</div>
          <div className="gl-list">
            {lines.map(l => (
              <Line key={l.id} line={l} item={menu.find(m => sameId(m.id, l.itemId))} addons={addons} itemAddons={itemAddons} onChange={onChange} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
