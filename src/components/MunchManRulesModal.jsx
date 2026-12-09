import React, { useEffect } from 'react';
import { X, Flame } from 'lucide-react';
import './MunchManRulesModal.css';

export default function MunchManRulesModal({ isOpen, onClose, onConfirm, streak = 0 }) {
  // Escape-to-close, matching the shared Modal component's default behavior.
  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="munchman-rules-overlay" onClick={onClose}>
      <div className="munchman-rules-card" onClick={(e) => e.stopPropagation()}>
        <button className="munchman-close-btn" onClick={onClose}>
          <X size={20} />
        </button>

        <h2 className="munchman-rules-title">🎮 Munch-Man Rules</h2>

        {streak > 0 && (
          <div className="munchman-streak-badge">
            <Flame size={14} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />
            Current Daily Streak: {streak} Day{streak > 1 ? 's' : ''}!
          </div>
        )}

        <div className="munchman-rules-list">
          <div className="munchman-rule-item">
            <span className="munchman-rule-icon">🟡</span>
            <div><strong>Munch the Burgers:</strong> Clear a maze to move up a level. There are 4 mazes: eat 80% of the burgers on the first maze, 90% on the second, and all of them on the third and fourth. On the first two, eat every last burger for a +300 bonus (you get a few seconds after reaching the target). Each maze you clear adds 20 seconds. Your score counts toward your <strong>Burger XP</strong>.</div>
          </div>
          <div className="munchman-rule-item">
            <span className="munchman-rule-icon">👻</span>
            <div><strong>Avoid Food Ghosts:</strong> Stay away from Sauce, Grease, and Crumb unless powered up!</div>
          </div>
          <div className="munchman-rule-item">
            <span className="munchman-rule-icon">⚡</span>
            <div><strong>Power Pellets:</strong> Grab orange pellets to turn ghosts blue and munch them for extra game score!</div>
          </div>
          <div className="munchman-rule-item">
            <span className="munchman-rule-icon">🎁</span>
            <div><strong>Burger XP:</strong> Reach 1,000 in a week across the arcade games for a Monsta Coins bonus, and climb the monthly contest. Keep a daily streak for bragging rights!</div>
          </div>
        </div>

        <button className="munchman-btn" style={{ width: '100%' }} onClick={onConfirm}>
          Got it! Let's Play
        </button>
      </div>
    </div>
  );
}
