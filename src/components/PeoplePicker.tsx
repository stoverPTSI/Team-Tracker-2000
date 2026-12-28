import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { byLastName, displayName, lastFirstName, type Person, type Sharing } from '../lib/types';

interface DropdownProps {
  label: ReactNode;
  summary: string;
  quick: { label: string; on: boolean; pick: () => void }[];
  options: Person[];
  isTicked: (id: string) => boolean;
  onTick: (id: string, ticked: boolean) => void;
  className: string;
}

/** A drop-down of checkboxes, one per person, with a few one-click choices at the top. */
function PeopleDropdown({ label, summary, quick, options, isTicked, onTick, className }: DropdownProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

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

  return (
    <div
      className={`field people-picker ${className}`}
      ref={boxRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault(); // don't also close the dialog this may be in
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
            {quick.map((q) => <button key={q.label} type="button" aria-pressed={q.on} onClick={q.pick}>{q.label}</button>)}
          </div>
          <div className="picker-list">
            {[...options].sort(byLastName).map((p) => (
              <label key={p.id}>
                <input type="checkbox" checked={isTicked(p.id)} onChange={(e) => onTick(p.id, e.target.checked)} />
                {lastFirstName(p)}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface Props {
  label: string;
  allLabel: string; // what "no one in particular" means for this viewer, e.g. "Everyone"
  me: Person;
  people: Map<string, Person>;
  /** Ids of the ticked people. Empty means everyone. */
  selected: string[];
  onChange: (ids: string[]) => void;
}

/** Chooses whose trips to show. */
export function PeoplePicker({ label, allLabel, me, people, selected, onChange }: Props) {
  const onlyMe = selected.length === 1 && selected[0] === me.id;
  return (
    <PeopleDropdown
      className="inline"
      label={label}
      summary={selected.length === 0 ? allLabel : selected.length > 1 ? `${selected.length} people` : onlyMe ? 'Just me' : displayName(people.get(selected[0]))}
      quick={[
        { label: allLabel, on: selected.length === 0, pick: () => onChange([]) },
        { label: 'Just me', on: onlyMe, pick: () => onChange([me.id]) },
      ]}
      options={[...people.values()]}
      isTicked={(id) => selected.includes(id)}
      onTick={(id, ticked) => onChange(ticked ? [...selected, id] : selected.filter((x) => x !== id))}
    />
  );
}

export function sharingSummary({ everyone, ids }: Sharing, people: Person[]): string {
  if (everyone) return 'Everyone';
  if (ids.length === 0) return 'Not shared';
  return ids.length === 1 ? displayName(people.find((p) => p.id === ids[0])) : `${ids.length} people`;
}

/** Chooses who a trip is shared with. `people` leaves out the trip's owner. */
export function SharePicker({ people, value, onChange }: { people: Person[]; value: Sharing; onChange: (v: Sharing) => void }) {
  return (
    <PeopleDropdown
      className="share-picker"
      label={<>Share with <em>optional</em></>}
      summary={sharingSummary(value, people)}
      quick={[
        { label: 'Not shared', on: !value.everyone && value.ids.length === 0, pick: () => onChange({ everyone: false, ids: [] }) },
        { label: 'Everyone', on: value.everyone, pick: () => onChange({ everyone: true, ids: [] }) },
      ]}
      options={people}
      isTicked={(id) => value.everyone || value.ids.includes(id)}
      onTick={(id, ticked) => {
        const now = value.everyone ? people.map((p) => p.id) : value.ids;
        onChange({ everyone: false, ids: ticked ? [...now, id] : now.filter((x) => x !== id) });
      }}
    />
  );
}
