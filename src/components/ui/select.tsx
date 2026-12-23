import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

interface SelectProps<T extends string> extends Omit<
  ComponentProps<"select">,
  "value" | "onChange" | "children"
> {
  value: T | "";
  onValueChange: (value: T) => void;
  options: { value: T; label: ReactNode }[];
  /** Shown while nothing is selected. */
  placeholder?: string;
}

/** The browser's own list: it works with a keyboard, a screen reader and a phone. */
export function Select<T extends string>({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  ...props
}: SelectProps<T>) {
  return (
    <select
      value={value}
      onChange={(event) => onValueChange(event.target.value as T)}
      className={cn(
        "h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2 ring-offset-background disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      {placeholder && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
