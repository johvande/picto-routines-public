import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

// shadcn/ui button (new-york), on our tokens: pill corners, at least 3rem high (A11Y-01).
// There is no preflight, and the legacy `button` rule in app.css sets a border, radius,
// background and padding, so every variant sets those itself.
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border border-transparent font-sans font-semibold whitespace-nowrap no-underline transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  {
    variants: {
      variant: {
        // Darker on hover, not lighter: white on 90% teal is 4.50:1, right at the AA edge.
        primary: 'bg-accent text-accent-ink hover:brightness-90',
        secondary: 'border-line bg-surface text-ink hover:bg-accent-soft',
        ghost: 'bg-transparent text-ink hover:bg-accent-soft',
        danger: 'bg-danger text-accent-ink hover:bg-danger/90',
      },
      size: {
        md: 'min-h-12 px-5 py-2',
        lg: 'min-h-14 px-7 py-3 text-lg',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

function Button({
  className,
  variant = 'primary',
  size = 'md',
  asChild = false,
  ...props
}: ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
