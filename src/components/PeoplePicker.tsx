import { useEffect, useId, useRef, useState } from 'react';
import { byLastName, displayName, lastFirstName, type Profile } from '../lib/types';

interface Props {
  label: string;
  allLabel: string; // what "no one in particular" means for this viewer, e.g. "Everyone"
  me: Profile;
  people: Map<string, Profile>;
  /** Ids of the ticked people. Empty means everyone. */
  selected: string[];
  onChange: (ids: string[]) => void;
}

/** A drop-down of checkboxes for showing any subset of people. */
export function PeoplePicker({ label, allLabel, me, people, selected, onChange }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const options = [...people.values()].sort(byLastName);

  useEffect(() => {
    if (!open) return;
    const closeIfOutside = (e: Event) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeIfOutside);
    document.addEventListener('focusin', closeIfOutside);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside);
      document.removeEventListener('focusin', closeIfOutside);
    };
  }, [open]);

  const summary =
    selected.length === 0 ? allLabel
    : selected.length > 1 ? `${selected.length} people`
    : selected[0] === me.id ? 'Just me'
    : displayName(people.get(selected[0]));

  return (
    <div
      className="field inline people-picker"
      ref={boxRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <span id={`${id}-label`}>{label}</span>
      <button
        type="button"
        ref={buttonRef}
        id={`${id}-button`}
        className="picker-button"
        aria-labelledby={`${id}-label ${id}-button`}
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        onClick={() => setOpen(!open)}
      >
        <span>{summary}</span>
        <i aria-hidden="true" />
      </button>
      {open && (
        <div className="picker-panel" id={`${id}-panel`} role="group" aria-labelledby={`${id}-label`}>
          <div className="picker-quick">
            <button type="button" aria-pressed={selected.length === 0} onClick={() => onChange([])}>{allLabel}</button>
            <button type="button" aria-pressed={selected.length === 1 && selected[0] === me.id} onClick={() => onChange([me.id])}>Just me</button>
          </div>
          <div className="picker-list">
            {options.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={(e) => onChange(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))}
                />
                {lastFirstName(p)}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
