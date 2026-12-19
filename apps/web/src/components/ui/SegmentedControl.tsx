interface SegmentedOption {
  value: string;
  label: string;
  disabled?: boolean | undefined;
}

interface SegmentedControlProps {
  label: string;
  value: string;
  options: readonly SegmentedOption[];
  onChange: (value: string) => void;
  name?: string | undefined;
}

export function SegmentedControl({ label, value, options, onChange, name }: SegmentedControlProps) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            className={`segmented__option ${selected ? 'segmented__option--selected' : ''}`.trim()}
            aria-pressed={selected}
            disabled={option.disabled}
            name={name}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
