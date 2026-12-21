import type { Player, Team } from '../../../shared/cricket.js';

/** Fictional franchises: the demo league never uses real players' names or stats. */
type Row = [name: string, role: Player['role'], bat: number, bowl?: number, style?: Player['style']];

function team(code: string, name: string, color: string, rows: Row[]): Team {
  return {
    code,
    name,
    color,
    players: rows.map(([pname, role, bat, bowl, style], i) => ({
      id: `${code.toLowerCase()}-${i + 1}`,
      name: pname,
      short: pname.split(' ').slice(-1)[0]!,
      role,
      bat,
      ...(bowl != null ? { bowl } : {}),
      ...(style ? { style } : {}),
    })),
  };
}

export const TEAMS: Team[] = [
  team('MUM', 'Mumbai Monsoons', '#3B82F6', [
    ['Arjun Mehta', 'bat', 0.82],
    ['Liam Carter', 'bat', 0.78],
    ['Kabir Sethi', 'bat', 0.8],
    ['Rohan Iyer', 'wk', 0.74],
    ['Dev Malhotra', 'ar', 0.66, 0.6, 'pace'],
    ['Sameer Qureshi', 'ar', 0.6, 0.66, 'spin'],
    ['Ollie Brandt', 'ar', 0.55, 0.62, 'pace'],
    ['Nikhil Rana', 'bowl', 0.34, 0.74, 'spin'],
    ['Jasraj Gill', 'bowl', 0.28, 0.8, 'pace'],
    ['Aman Thakur', 'bowl', 0.22, 0.72, 'pace'],
    ['Pranav Joshi', 'bowl', 0.18, 0.7, 'spin'],
  ]),
  team('CHE', 'Chennai Cyclones', '#F59E0B', [
    ['Vikram Rao', 'bat', 0.8],
    ['Karthik Raman', 'bat', 0.76],
    ['Ryan du Toit', 'bat', 0.79],
    ['Siddharth Nair', 'wk', 0.72],
    ['Harish Kumar', 'ar', 0.64, 0.64, 'spin'],
    ['Matt Ellison', 'ar', 0.62, 0.63, 'pace'],
    ['Ashwin Pillai', 'ar', 0.5, 0.75, 'spin'],
    ['Deepak Varma', 'bowl', 0.3, 0.72, 'pace'],
    ['Tushar Shinde', 'bowl', 0.26, 0.77, 'pace'],
    ['Imran Sheikh', 'bowl', 0.2, 0.71, 'spin'],
    ['Lokesh Babu', 'bowl', 0.16, 0.69, 'pace'],
  ]),
  team('KOL', 'Kolkata Comets', '#A855F7', [
    ['Ishaan Ghosh', 'bat', 0.79],
    ['Jack Hollis', 'bat', 0.81],
    ['Ritwik Sen', 'bat', 0.75],
    ['Anirban Das', 'wk', 0.7],
    ['Sourav Mitra', 'ar', 0.66, 0.6, 'pace'],
    ['Andre Lewis', 'ar', 0.68, 0.62, 'pace'],
    ['Sunil Bose', 'ar', 0.48, 0.76, 'spin'],
    ['Mohit Yadav', 'bowl', 0.3, 0.73, 'pace'],
    ['Arnab Paul', 'bowl', 0.24, 0.71, 'spin'],
    ['Varun Chakra', 'bowl', 0.2, 0.79, 'spin'],
    ['Akash Mondal', 'bowl', 0.15, 0.7, 'pace'],
  ]),
  team('BLR', 'Bengaluru Blasters', '#EF4444', [
    ['Aditya Hegde', 'bat', 0.83],
    ['Faf Visser', 'bat', 0.77],
    ['Rajat Patil', 'bat', 0.76],
    ['Dinesh Shetty', 'wk', 0.73],
    ['Glenn Marsh', 'ar', 0.7, 0.58, 'spin'],
    ['Mahesh Gowda', 'ar', 0.58, 0.65, 'pace'],
    ['Krunal Desai', 'ar', 0.52, 0.68, 'spin'],
    ['Yash Dayal', 'bowl', 0.27, 0.74, 'pace'],
    ['Harsh Naik', 'bowl', 0.24, 0.78, 'pace'],
    ['Chahal Prasad', 'bowl', 0.18, 0.75, 'spin'],
    ['Siraj Ahmed', 'bowl', 0.15, 0.73, 'pace'],
  ]),
];

export const VENUES = [
  'Wankhede Arena, Mumbai',
  'Marina Oval, Chennai',
  'Eden Park Stadium, Kolkata',
  'Garden City Ground, Bengaluru',
  'Narmada Stadium, Ahmedabad',
];

export function teamByCode(code: string): Team {
  const t = TEAMS.find((x) => x.code === code);
  if (!t) throw new Error(`unknown team ${code}`);
  return t;
}

/** Deterministic fixture for game n of the forever-looping demo match. */
export function fixtureFor(game: number, coinFlip: boolean) {
  const pairs: [number, number][] = [
    [0, 1],
    [2, 3],
    [0, 2],
    [1, 3],
    [0, 3],
    [1, 2],
  ];
  const [a, b] = pairs[(game - 1) % pairs.length]!;
  const t1 = TEAMS[a]!;
  const t2 = TEAMS[b]!;
  const venue = VENUES[(game - 1) % VENUES.length]!;
  return coinFlip ? { team1: t1, team2: t2, venue } : { team1: t2, team2: t1, venue };
}
