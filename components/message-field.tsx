import { useId, type ComponentProps } from 'react';

export function MessageField({
  label,
  maxLength,
  value,
  ...props
}: ComponentProps<'textarea'> & { label: string; maxLength: number; value: string }) {
  const id = useId();
  return (
    <div className="message-field">
      <label htmlFor={id}>{label}</label>
      <small id={id + '-count'}>
        {value.length} / {maxLength}
      </small>
      <textarea {...props} id={id} value={value} maxLength={maxLength} aria-describedby={id + '-count'} />
    </div>
  );
}
