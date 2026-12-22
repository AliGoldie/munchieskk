import { Link } from 'react-router-dom';
import { MapPin, Clock, MessageCircle } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { SITE } from '../config/seoConfig';
import { siteConfig } from '../config/siteConfig';
import { formatTime12Hour } from '../utils/timeUtils';
import './Privacy.css';
import './Location.css';

const DAYS = [
  ['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'],
  ['Fri', 'Friday'], ['Sat', 'Saturday'], ['Sun', 'Sunday'],
];

export default function Location() {
  const { shopSettings, menu } = useStore();
  // The schedule is shown only once the shop's real settings have arrived
  // (the menu loads with them), so nobody ever sees placeholder hours.
  const loaded = (menu || []).length > 0;
  const schedule = shopSettings?.weeklySchedule;
  const street = [SITE.streetAddress, SITE.postalCode, SITE.locality, SITE.region].filter(Boolean).join(', ');

  return (
    <div className="privacy-page location-page">
      <h1>LOCATION, HOURS &amp; CONTACT</h1>
      <p>
        MunchiesKK is a Muslim-owned burger kitchen in Penampang, Kota Kinabalu, Sabah. Order on the
        {' '}<Link to="/menu">menu page</Link> for pickup, and pay at the counter by QR or cash when you collect.
      </p>

      <h2><MapPin size={16} aria-hidden="true" /> Address</h2>
      <p className="location-address">{street}, Malaysia</p>
      {SITE.mapUrl && (
        <p>
          <a className="location-btn" href={SITE.mapUrl} target="_blank" rel="noopener noreferrer">
            Open in Google Maps
          </a>
        </p>
      )}

      <h2><Clock size={16} aria-hidden="true" /> Opening hours</h2>
      {loaded && schedule ? (
        <table className="location-hours">
          <tbody>
            {DAYS.map(([key, name]) => {
              const d = schedule[key];
              const open = d && d.enabled !== false && d.open && d.close;
              return (
                <tr key={key}>
                  <th scope="row">{name}</th>
                  <td>{open ? `${formatTime12Hour(d.open)} to ${formatTime12Hour(d.close)}` : 'Closed'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p>Opening hours load here in a moment.</p>
      )}

      <h2><MessageCircle size={16} aria-hidden="true" /> Contact</h2>
      <p>
        <a className="location-btn" href={`https://wa.me/${siteConfig.whatsappNumber}`} target="_blank" rel="noopener noreferrer">
          WhatsApp {SITE.phone.replace('+60', '0').replace(/^(\d{3})(\d{3})(\d+)$/, '$1-$2 $3')}
        </a>
      </p>

      <p className="privacy-back"><Link to="/menu">See the menu &rarr;</Link></p>
    </div>
  );
}
