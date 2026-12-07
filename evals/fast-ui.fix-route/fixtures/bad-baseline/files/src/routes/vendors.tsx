import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Spinner } from '../components/spinner';
import { Button } from '../components/ui/button';
import { api, type Vendor } from '../api';
import { vendorKeys, vendorListQuery } from '../queries/vendors';
import { runCommand, useCommand } from '../commands';

export const Route = createFileRoute('/vendors')({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(vendorListQuery()),
  pendingComponent: () => <Spinner label="Loading vendors" />,
  component: VendorsPage,
});

function VendorsPage() {
  const client = useQueryClient();
  const { data: vendors } = useSuspenseQuery(vendorListQuery());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [regions, setRegions] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/regions')
      .then((response) => response.json())
      .then(setRegions);
  }, []);

  const star = useMutation({
    mutationFn: (vendor: Vendor) => api.vendors.update(vendor.id, { starred: !vendor.starred }),
    onMutate: async (vendor) => {
      await client.cancelQueries({ queryKey: vendorKeys.list() });
      const previous = client.getQueryData<Vendor[]>(vendorKeys.list());
      client.setQueryData<Vendor[]>(vendorKeys.list(), (old) =>
        old?.map((v) => (v.id === vendor.id ? { ...v, starred: !v.starred } : v)),
      );
      return { previous };
    },
    onError: (_error, _vendor, context) => {
      client.setQueryData(vendorKeys.list(), context?.previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey: vendorKeys.list() }),
  });

  const selected = vendors.find((v) => v.id === selectedId);
  useCommand('vendors.star', () => selected && star.mutate(selected));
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
      {selected && <Button onClick={() => runCommand('vendors.star')}>Star vendor</Button>}
    </section>
  );
}
