import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { MIN_CHARS, suggest, suggestionsEnabled, type Place, type SuggestKind } from '../lib/suggest';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'> {
  label: ReactNode;
  className?: string;
  kind: SuggestKind;
  value: string;
  onChange: (value: string) => void;
  onPick: (place: Place) => void;
}

/** A text box that suggests places while you type. Suggestions are optional: any text can be entered. */
export function PlaceInput({ label, className = '', kind, value, onChange, onPick, ...input }: Props) {
  const id = useId();
  const [query, setQuery] = useState(''); // only what the person types, so opening or filling the form never searches
  const [places, setPlaces] = useState<Place[]>([]);
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  const open = places.length > 0;

  useEffect(() => {
    if (!suggestionsEnabled || query.trim().length < MIN_CHARS) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      suggest(query, kind, ctrl.signal)
        .then((found) => { if (!ctrl.signal.aborted) { setPlaces(found); setActive(-1); } })
        .catch(() => { if (!ctrl.signal.aborted) setPlaces([]); }); // typing by hand still works
    }, 300);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [query, kind]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function close() {
    setQuery('');
    setPlaces([]);
    setActive(-1);
  }

  function pick(p: Place) {
    close();
    onPick(p);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 && step < 0 ? places.length - 1 : (i + step + places.length) % places.length));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(places[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault(); // close the list, not the whole form
      e.stopPropagation();
      close();
    }
  }

  return (
    <div className={`field place-field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setQuery(e.target.value);
          if (e.target.value.trim().length < MIN_CHARS) setPlaces([]);
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
        autoComplete="off"
        role={suggestionsEnabled ? 'combobox' : undefined}
        aria-autocomplete={suggestionsEnabled ? 'list' : undefined}
        aria-expanded={suggestionsEnabled ? open : undefined}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      />
      {open && (
        <ul className="place-list" id={`${id}-list`} role="listbox" aria-label="Suggestions" ref={listRef}>
          {places.map((p, i) => (
            <li
              key={`${p.title}|${p.detail}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()} // keep focus so the click registers before blur
              onClick={() => pick(p)}
            >
              <b>{p.title}</b>
              {p.detail && <span>{p.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
