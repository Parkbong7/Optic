// A customer's name as a link to the profile. Plain text for users who cannot open customers.

import { Link } from 'react-router';
import { useAccess } from '../hooks/useAccess';
import { customerName } from '../lib/domain';

export function CustomerLink({ id }: { id: string }) {
  const { s, can } = useAccess();
  const name = customerName(s, id);
  if (!id || name === 'Walk-in customer') return <span className="text-mute">Walk-in customer</span>;
  if (!can('customers')) return <span>{name}</span>;
  return (
    <Link to={`/customers/${id}`} className="font-semibold text-blue hover:underline">
      {name}
    </Link>
  );
}
