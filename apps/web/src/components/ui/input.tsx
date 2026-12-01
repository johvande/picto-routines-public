import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

// shadcn/ui input (new-york), on our tokens: at least 3rem high (A11Y-01), a strong border
// (3:1, WCAG 1.4.11) and the same 3px focus ring as the buttons.
function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'block min-h-12 w-full min-w-0 rounded-xl border border-line-strong bg-surface px-4 py-2 font-sans text-base text-ink transition-colors selection:bg-accent selection:text-accent-ink file:inline-flex file:border-0 file:bg-transparent file:font-medium file:text-ink placeholder:text-muted focus-visible:border-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger motion-reduce:transition-none',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
