import { createFileRoute } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Button } from '../components/ui/button';
import { Kbd } from '../components/ui/kbd';
import { toast } from '../components/toast';
import { api, type Vendor } from '../api';
import { regionListQuery, vendorKeys, vendorListQuery } from '../queries/vendors';
import { keyHint, runCommand, useCommand } from '../commands';

export const Route = createFileRoute('/vendors')({
  loader: ({ context: { queryClient } }) =>
    queryClient.query({ ...vendorListQuery(), staleTime: 'static' }),
  pendingComponent: VendorsSkeleton,
  component: VendorsPage,
});

function VendorsSkeleton() {
  return (
    <section aria-busy="true">
      <div className="h-8 w-48 rounded bg-muted" />
      <ul>
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="h-6 rounded bg-muted" />
        ))}
      </ul>
    </section>
  );
}

function VendorsPage() {
  const client = useQueryClient();
  const { data: vendors } = useSuspenseQuery(vendorListQuery());
  const { data: regions = [] } = useQuery(regionListQuery());
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const star = useMutation({
    mutationKey: ['vendors', 'star'],
    mutationFn: (vendor: Vendor) => api.vendors.update(vendor.id, { starred: !vendor.starred }),
    onMutate: async (vendor, { client: c }) => {
      await c.cancelQueries({ queryKey: vendorKeys.list() });
      const previous = c.getQueryData<Vendor[]>(vendorKeys.list());
      c.setQueryData<Vendor[]>(vendorKeys.list(), (old) =>
        old?.map((v) => (v.id === vendor.id ? { ...v, starred: !v.starred } : v)),
      );
      return { previous };
    },
    onError: (_error, _vendor, result, { client: c }) => {
      c.setQueryData(vendorKeys.list(), result?.previous);
      toast.error('Could not star the vendor. Change undone.');
    },
    onSettled: (_data, _error, _vendor, _result, { client: c }) =>
      c.isMutating({ mutationKey: ['vendors', 'star'] }) === 1 &&
      c.invalidateQueries({ queryKey: vendorKeys.list() }),
  });

  const selected = vendors.find((v) => v.id === selectedId);
  const starSelected = useCallback(() => {
    if (selected !== undefined) star.mutate(selected);
  }, [selected, star]);
  useCommand('vendors.star', starSelected);

  return (
    <section>
      <h1>Vendors in {regions.length} regions</h1>
      <ul>
        {vendors.map((vendor) => (
          <li key={vendor.id} tabIndex={0} onFocus={() => setSelectedId(vendor.id)}>
            {vendor.starred ? '★ ' : ''}
            {vendor.name}
          </li>
        ))}
      </ul>
      {selected && (
        <Button onClick={() => runCommand('vendors.star')} aria-keyshortcuts="S">
          Star vendor <Kbd>{keyHint('vendors.star')}</Kbd>
        </Button>
      )}
    </section>
  );
}
