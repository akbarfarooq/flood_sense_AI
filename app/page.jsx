import { FloodMap } from './flood-map.jsx';

export const metadata = { title: 'Karachi flood map' };

export default async function MapPage({ searchParams }) {
  const { incident } = await searchParams;
  return <FloodMap initialIncident={typeof incident === 'string' ? incident : null} />;
}
