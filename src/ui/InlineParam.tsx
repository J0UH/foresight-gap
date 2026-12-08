export interface InlineParamOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

interface InlineParamProps<T extends string> {
  readonly ariaLabel: string;
  readonly value: T;
  readonly options: readonly InlineParamOption<T>[];
  readonly onChange: (next: T) => void;
}

export function InlineParam<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: InlineParamProps<T>) {
  return (
    <span className="inline-param-wrap">
      <select
        className="inline-param-select"
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </span>
  );
}
