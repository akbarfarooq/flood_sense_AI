import { connection } from 'next/server';
import { FloodSenseProvider } from './floodsense-provider.jsx';
import 'leaflet/dist/leaflet.css';
import '../web/styles.css';

export const metadata = {
  title: { default: 'FloodSense AI', template: '%s · FloodSense AI' },
  description: 'Community reports of road waterlogging in Karachi.',
};

export const viewport = { themeColor: '#f7f8f5' };

export default async function RootLayout({ children }) {
  await connection();
  return (
    <html lang="en">
      <body>
        <FloodSenseProvider>{children}</FloodSenseProvider>
      </body>
    </html>
  );
}
