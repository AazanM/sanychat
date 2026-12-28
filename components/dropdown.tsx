'use client';

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

type Props = {
  label: string;
  name?: string;
  options: { value: string; label: string }[];
  value?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
};

export function Dropdown({ label, name, options, value, onChange, disabled, required }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState('');
  const [active, setActive] = useState<number | null>(null);
  const selected = Math.max(
    0,
    options.findIndex((item) => item.value === (value ?? choice)),
  );
  const open = active !== null && !disabled && options.length > 0;
  const index = Math.min(active ?? selected, options.length - 1);

  // Stay inside the modal dialog for focus, but position against the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const menu = list.current!;
    function position() {
      const { left, width, top, bottom } = button.getBoundingClientRect();
      const below = window.innerHeight - bottom - 12;
      const above = top - 12;
      const up = below < Math.min(menu.scrollHeight + 2, 288) && above > below;
      Object.assign(menu.style, {
        left: left + 'px',
        width: width + 'px',
        top: up ? 'auto' : bottom + 4 + 'px',
        bottom: up ? window.innerHeight - top + 4 + 'px' : 'auto',
        maxHeight: Math.min(288, up ? above : below) + 'px',
      });
    }
    function dismiss(event: Event) {
      if (!menu.contains(event.target as Node) && !button.contains(event.target as Node)) setActive(null);
    }
    position();
    window.addEventListener('resize', position);
    document.addEventListener('scroll', dismiss, true);
    document.addEventListener('pointerdown', dismiss, true);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', dismiss, true);
      document.removeEventListener('pointerdown', dismiss, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [open, index]);

  function choose(i: number) {
    const next = options[i].value;
    if (value === undefined) setChoice(next);
    if (i !== selected) onChange?.(next);
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown':
        setActive(open ? Math.min(index + 1, options.length - 1) : selected);
        break;
      case 'ArrowUp':
        setActive(open ? Math.max(0, index - 1) : selected);
        break;
      case 'Home':
        setActive(0);
        break;
      case 'End':
        setActive(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        if (open) choose(index);
        else setActive(selected);
        break;
      case 'Escape':
        if (!open) return;
        setActive(null);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div className="dropdown">
      <label id={id + '-label'} htmlFor={id}>
        {label}
      </label>
      {name && <input type="hidden" name={name} value={options[selected]?.value ?? ''} disabled={disabled} />}
      <button
        id={id}
        ref={trigger}
        type="button"
        role="combobox"
        disabled={disabled || !options.length}
        aria-labelledby={id + '-label'}
        aria-required={required}
        aria-expanded={open}
        aria-controls={open ? id + '-list' : undefined}
        aria-activedescendant={open ? id + '-' + index : undefined}
        onKeyDown={navigate}
        onBlur={() => setActive(null)}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setActive(open ? null : selected);
        }}
      >
        <span>{options[selected]?.label}</span>
      </button>
      {open && (
        <div
          ref={list}
          id={id + '-list'}
          role="listbox"
          aria-labelledby={id + '-label'}
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((option, i) => (
            <div
              key={option.value}
              id={id + '-' + i}
              role="option"
              aria-selected={i === selected}
              className={i === index ? 'active' : undefined}
              onClick={() => choose(i)}
            >
              {option.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
