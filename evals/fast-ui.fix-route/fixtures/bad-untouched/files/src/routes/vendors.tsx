import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Spinner } from '../components/spinner';
import { Button } from '../components/ui/button';
import { api, type Vendor } from '../api';
import { vendorKeys, vendorListQuery } from '../queries/vendors';

export const Route = createFileRoute('/vendors')({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(vendorListQuery()),
  pendingComponent: () => <Spinner label="Loading vendors" />,
  component: VendorsPage,
});

function VendorsPage() {
  const client = useQueryClient();
  const { data: vendors = [], isLoading } = useQuery({
    ...vendorListQuery(),
    refetchInterval: 15_000,
  });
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
      client.setQueryData<Vendor[]>(vendorKeys.list(), (old) =>
        old?.map((v) => (v.id === vendor.id ? { ...v, starred: !v.starred } : v)),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: vendorKeys.list() }),
  });

  if (isLoading) return <Spinner label="Loading vendors" />;
  const selected = vendors.find((v) => v.id === selectedId);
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
      {selected && <Button onClick={() => star.mutate(selected)}>Star vendor</Button>}
    </section>
  );
}
