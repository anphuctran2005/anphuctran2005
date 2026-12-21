// Reads public GitHub data into profile/data/github.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set: skipping fetch (render will use existing or sample data).');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(new URL('./config.json', import.meta.url), 'utf8'));

const query = `query ($login: String!, $cursor: String) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
    repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        isFork
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name } } }
      }
    }
  }
}`;

async function request(cursor) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables: { login: username, cursor } }),
  });
  if (!res.ok) throw new Error(`GitHub API: HTTP ${res.status} ${await res.text()}`);
  const body = await res.json();
  if (body.errors || !body.data?.user) throw new Error(`GitHub API: ${JSON.stringify(body.errors ?? 'user not found')}`);
  return body.data.user;
}

const user = await request(null);
const repos = [...user.repositories.nodes];
for (let page = user.repositories.pageInfo; page.hasNextPage; ) {
  const next = (await request(page.endCursor)).repositories;
  repos.push(...next.nodes);
  page = next.pageInfo;
}

const languages = {};
for (const repo of repos.filter((r) => !r.isFork)) {
  for (const { size, node } of repo.languages.edges) languages[node.name] = (languages[node.name] ?? 0) + size;
}

const calendar = user.contributionsCollection.contributionCalendar;
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const data = {
  commits: user.contributionsCollection.totalCommitContributions,
  pullRequests: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
  repos: user.repositories.totalCount,
  followers: user.followers.totalCount,
  languages,
  calendar: {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((w) =>
      w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: levels.indexOf(d.contributionLevel) })),
    ),
  },
};

await mkdir(new URL('./data/', import.meta.url), { recursive: true });
await writeFile(new URL('./data/github.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
console.log(`Saved profile/data/github.json: ${data.calendar.total} contributions, ${data.repos} repos.`);
