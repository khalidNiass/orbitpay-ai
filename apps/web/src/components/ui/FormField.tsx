import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

interface FieldChromeProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}

interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'prefix'>, FieldChromeProps {
  id?: string | undefined;
  prefix?: ReactNode | undefined;
  suffix?: ReactNode | undefined;
  containerClassName?: string | undefined;
}

export function TextField({
  label,
  hint,
  error,
  id,
  prefix,
  suffix,
  containerClassName = '',
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`field ${containerClassName}`.trim()}>
      <label className="field__label" htmlFor={inputId}>
        {label}
      </label>
      <div className={`field__control ${error ? 'field__control--error' : ''}`.trim()}>
        {prefix ? <span className="field__affix">{prefix}</span> : null}
        <input
          {...rest}
          id={inputId}
          className={`field__input ${className}`.trim()}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        {suffix ? <span className="field__affix">{suffix}</span> : null}
      </div>
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface AmountInputProps extends Omit<
  TextFieldProps,
  'suffix' | 'inputMode' | 'type' | 'prefix'
> {
  asset?: string | undefined;
}

export function AmountInput({ asset = 'XLM', ...props }: AmountInputProps) {
  return (
    <TextField
      {...props}
      type="text"
      inputMode="decimal"
      suffix={<span className="field__asset">{asset}</span>}
    />
  );
}

type AddressInputProps = Omit<TextFieldProps, 'type' | 'autoComplete' | 'spellCheck' | 'prefix'>;

export function AddressInput(props: AddressInputProps) {
  return <TextField {...props} type="text" autoComplete="off" spellCheck={false} />;
}

interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean | undefined;
}

interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'>, FieldChromeProps {
  id?: string | undefined;
  options: readonly SelectOption[];
  containerClassName?: string | undefined;
}

export function Select({
  label,
  hint,
  error,
  id,
  options,
  containerClassName = '',
  className = '',
  'aria-describedby': ariaDescribedBy,
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`field ${containerClassName}`.trim()}>
      <label className="field__label" htmlFor={selectId}>
        {label}
      </label>
      <div className={`field__control ${error ? 'field__control--error' : ''}`.trim()}>
        <select
          {...rest}
          id={selectId}
          className={`field__input field__select ${className}`.trim()}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
