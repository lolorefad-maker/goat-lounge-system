import { productImage } from '@lounge/core';
import { clsx } from 'clsx';
import { Coffee } from 'lucide-react';
import type { Product } from '../../lib/types';

const files = import.meta.glob<string>('../../assets/products/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
export const photoUrl = (key: string) => files[`../../assets/products/${key}.webp`];

type Shown = Pick<Product, 'name' | 'category' | 'price' | 'image'>;

/** Worked out once per product as it is now, not on every tap that redraws the list. */
const keys = new WeakMap<Shown, ReturnType<typeof productImage>>();
const photoKey = (p: Shown) => {
  if (!keys.has(p)) keys.set(p, productImage(p));
  return keys.get(p)!;
};
export const hasPhoto = (p: Shown) => photoKey(p) !== null;

/** The product's photo; nothing for a product without one. The name is always written next to it. */
export function ProductPhoto({ product, className }: { product: Shown; className?: string }) {
  const key = photoKey(product);
  if (!key) return null;
  return <img src={photoUrl(key)} alt="" width={176} height={176} loading="lazy" decoding="async" draggable={false} className={clsx('shrink-0 rounded-control object-cover', className)} />;
}

/** Top of a product button. Buttons keep one height: a product without a photo gets a cup in its place. */
export function TilePhoto({ product }: { product: Shown }) {
  if (hasPhoto(product)) return <ProductPhoto product={product} className="mb-1.5 aspect-square w-full" />;
  return (
    <span className="mb-1.5 grid aspect-square w-full place-items-center rounded-control bg-surface-3 text-faint">
      <Coffee className="size-7" />
    </span>
  );
}
