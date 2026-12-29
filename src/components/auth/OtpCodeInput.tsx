import { useEffect, useRef } from "react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";

interface OtpCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Se llama al completar los 6 dígitos. */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  ariaLabel: string;
}

/** Seis casillas para el código de la app de autenticación. */
export function OtpCodeInput({ value, onChange, onComplete, disabled, autoFocus, ariaLabel }: OtpCodeInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Al deshabilitarse durante la petición el campo pierde el foco; tras un
  // código erróneo (valor vaciado) lo recuperamos para que se pueda reintentar sin clic.
  useEffect(() => {
    if (autoFocus && !disabled && value === "") inputRef.current?.focus();
  }, [autoFocus, disabled, value]);
  return (
    <InputOTP
      ref={inputRef}
      maxLength={6}
      value={value}
      onChange={onChange}
      onComplete={onComplete}
      disabled={disabled}
      autoFocus={autoFocus}
      inputMode="numeric"
      pattern="^[0-9]*$"
      aria-label={ariaLabel}
      containerClassName="justify-center"
    >
      <InputOTPGroup>
        {[0, 1, 2].map((i) => <InputOTPSlot key={i} index={i} className="h-11 w-10 text-base" />)}
      </InputOTPGroup>
      <span className="w-2" aria-hidden />
      <InputOTPGroup>
        {[3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} className="h-11 w-10 text-base" />)}
      </InputOTPGroup>
    </InputOTP>
  );
}
