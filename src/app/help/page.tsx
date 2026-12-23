import Link from 'next/link';
import { HelpCircle } from 'lucide-react';
import { Card } from '@/components/ui';
import { PageHeader } from '@/components/layout/PageHeader';

const PIN_COLORS = [
    { color: 'bg-green-600', text: '1 to 3' },
    { color: 'bg-amber-400', text: '4 to 10' },
    { color: 'bg-red-600', text: '11 to 20' },
    { color: 'bg-gray-600', text: 'not in the results' },
    { color: 'bg-gray-200 border border-gray-400', text: 'not scanned yet' },
];

const FIGURES = [
    { name: 'Average rank', text: 'The average position at the pins where the business was found. Read it together with the number of pins: #2 at 3 of 49 pins is not a good result.' },
    { name: 'In the top 3', text: 'The share of pins where the business is among the first three, the ones Google shows without a click.' },
    { name: 'Visibility', text: 'The positions weighted by how often people click them, from 0 to 100. 100 means first place at every pin. The best single figure to follow over time.' },
    { name: 'Share of voice', text: 'How much of all expected clicks in the area a business gets, compared with its competitors.' },
];

/** The same points as scoreCompleteness() in src/lib/apiParser.ts */
const PROFILE_SCORE: [string, number][] = [
    ['Business name', 15], ['Address', 15], ['Star rating', 10], ['Reviews', 10], ['Phone number', 10], ['Website', 10],
    ['Primary category', 10], ['More categories', 5], ['Price level', 5], ['Physical location', 5], ['Years in business', 5],
];

const FAQS = [
    { q: 'Why does the rank differ from what I see on my phone?', a: 'Google adapts results to the place, the language, the time and to what it knows about you. A scan searches from the exact position of each pin without an account or history, which is close to what a new customer standing there sees.' },
    { q: 'What does a pin marked with an exclamation mark mean?', a: 'Google could not be read there, for example because the connection failed. The pin is left out of all averages. The report has a button that searches only the missing pins again.' },
    { q: 'Google blocks my scans. What can I do?', a: 'Wait an hour, use fewer pins and scan weekly instead of daily. For larger volumes add proxies.', link: { href: '/settings#proxies', text: 'Set up proxies' } },
    { q: 'How often should I scan?', a: 'Weekly is enough for most campaigns. Rankings move by a position or two from day to day without a reason, so daily scans are mainly useful while you are testing a change.' },
    { q: 'Why is there no address for some businesses?', a: 'Businesses that work at their customers, such as plumbers, can hide their address on Google. They are marked as service-area businesses.' },
    { q: 'Where is my data?', a: 'In a database on this computer. The app talks to Google Maps, to OpenStreetMap for maps and addresses, and to GitHub to look for a new version. The desktop app also downloads the browser it scans with, once. Nothing is sent to us.' },
];

export default function HelpPage() {
    return (
        <div className="max-w-4xl mx-auto space-y-6">
            <PageHeader icon={HelpCircle} title="Help">How to run a scan and how to read the results.</PageHeader>

            <Section title="Run your first scan">
                <ol className="list-decimal pl-5 space-y-2">
                    <li>Open <TextLink href="/scans/new">New Ranking Report</TextLink>. <b>Quick Scan</b> shows who ranks for a search term. <b>My Business</b> also tracks one business.</li>
                    <li>Enter the search term the way a customer types it, for example &quot;emergency plumber&quot;, and choose the location.</li>
                    <li>Choose the grid. A <b>Geometric Grid</b> puts pins at equal distances around the center, as a square or a circle. A <b>Smart City Grid</b> puts one pin into every postal code or neighborhood of a city.</li>
                    <li>Drag pins to other places or remove those over water or outside your service area.</li>
                    <li>Run it once, daily or weekly. A scan needs roughly 7 to 20 seconds per pin.</li>
                </ol>
            </Section>

            <Section title="Read the map">
                <p>Every pin shows the position of the tracked business for somebody who searches there. Click a pin to see the complete list of results.</p>
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
                    {PIN_COLORS.map(({ color, text }) => (
                        <li key={text} className="flex items-center gap-2"><span className={`w-4 h-4 rounded-full ${color}`} /> {text}</li>
                    ))}
                </ul>
                <dl className="mt-5 space-y-3">
                    {FIGURES.map(({ name, text }) => (
                        <div key={name}><dt className="font-semibold text-gray-900">{name}</dt><dd>{text}</dd></div>
                    ))}
                </dl>
            </Section>

            <Section title="Schedules and alerts">
                <p>
                    Scans that repeat run on their own while the app is open. If the app was closed at the time, the run is caught up once after the next start.
                    You can change or stop them under <TextLink href="/schedules">Schedules</TextLink>.
                    If the average position moves by half a position or more, an alert appears on the <TextLink href="/">dashboard</TextLink>.
                    You can also get <TextLink href="/settings#notifications">desktop notifications</TextLink> or send events to other programs with <TextLink href="/settings#webhooks">webhooks</TextLink>.
                </p>
            </Section>

            <Section title="Profile score">
                <p>Shows how complete a Google Business Profile is, from 0 to 100. It counts what is visible in the search results, so a low score is a hint to look at the profile, not a ranking factor by itself.</p>
                <ul className="mt-3 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8">
                    {PROFILE_SCORE.map(([label, points]) => (
                        <li key={label} className="flex justify-between py-1.5 border-b border-gray-100"><span>{label}</span><b className="tabular-nums text-gray-900">{points}</b></li>
                    ))}
                </ul>
            </Section>

            <Section title="Questions">
                <dl className="space-y-4">
                    {FAQS.map(({ q, a, link }) => (
                        <div key={q}>
                            <dt className="font-semibold text-gray-900">{q}</dt>
                            <dd>{a} {link && <TextLink href={link.href}>{link.text}</TextLink>}</dd>
                        </div>
                    ))}
                </dl>
                <p className="mt-5">
                    Something does not work? <TextLink href="https://github.com/danishfareed/Google-Maps-SERP/issues">Report it on GitHub</TextLink> and add the entries from <TextLink href="/settings#logs">Settings &gt; Log</TextLink>.
                </p>
            </Section>

            <Section title="Data sources">
                <p>
                    Postal codes: <TextLink href="https://www.geonames.org/">GeoNames</TextLink>, licensed under <TextLink href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</TextLink>, converted to a compact format.
                    Maps, addresses and neighborhoods: &copy; <TextLink href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</TextLink>, available under the Open Database License.
                    This app is not affiliated with Google.
                </p>
            </Section>
        </div>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <Card noPadding className="p-4 sm:p-6">
            <h2 className="text-lg font-bold text-gray-900 mb-3">{title}</h2>
            <div className="text-sm text-gray-700 leading-relaxed">{children}</div>
        </Card>
    );
}

function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
    const className = 'font-medium text-blue-600 hover:underline';
    return href.startsWith('/')
        ? <Link href={href} className={className}>{children}</Link>
        : <a href={href} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>;
}
