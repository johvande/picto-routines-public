import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

// shadcn/ui textarea (new-york), on our tokens: a strong border (3:1, WCAG 1.4.11) and the
// same 3px focus ring as the buttons. Its height comes from `rows`, not from its content.
function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'block min-h-16 w-full rounded-xl border border-line-strong bg-surface px-4 py-3 font-sans text-base text-ink transition-colors placeholder:text-muted focus-visible:border-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger motion-reduce:transition-none',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
