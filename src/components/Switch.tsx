/** The shared on/off switch: a 48 x 28 track inside a 48 x 44 hit area (styles in styles/controls.css). */
export function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean, el: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => onChange(!checked, e.currentTarget)}
      className="nova-switch"
    >
      <span className="nova-switch-track" aria-hidden="true">
        <span className="nova-switch-knob" />
      </span>
    </button>
  );
}
