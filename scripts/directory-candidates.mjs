// Candidate feeds for the starter directory. Only the ones that pass scripts/check-directory.mjs
// (fetched from a machine with internet, parsed as a feed, title matching `expect`, recent posts)
// are copied into extension/lib/directory.js.
export const CANDIDATES = [
  // News
  { topic: 'News', name: 'BBC News', url: 'https://feeds.bbci.co.uk/news/rss.xml', kind: 'news', expect: /BBC/i, about: 'Top stories from the BBC, UK and world.' },
  { topic: 'News', name: 'NPR News', url: 'https://feeds.npr.org/1001/rss.xml', kind: 'news', expect: /NPR|News/i, about: 'US and world news from National Public Radio.' },
  { topic: 'News', name: 'The Guardian: World', url: 'https://www.theguardian.com/world/rss', kind: 'news', expect: /Guardian|World/i, about: 'World news from The Guardian.' },
  { topic: 'News', name: 'Al Jazeera English', url: 'https://www.aljazeera.com/xml/rss/all.xml', kind: 'news', expect: /Al Jazeera/i, about: 'International news from Doha, strong on the Middle East and Africa.' },
  { topic: 'News', name: 'DW News', url: 'https://rss.dw.com/rdf/rss-en-all', kind: 'news', expect: /DW|Deutsche Welle/i, about: "World news in English from Germany's public broadcaster." },
  // Technology
  { topic: 'Technology', name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', kind: 'news', expect: /Verge/i, about: 'Technology, science and culture news and reviews.' },
  { topic: 'Technology', name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', kind: 'news', expect: /Ars Technica/i, about: 'In-depth technology news, science and policy.' },
  { topic: 'Technology', name: 'Hacker News', url: 'https://news.ycombinator.com/rss', kind: 'news', expect: /Hacker News/i, about: 'The front page of Y Combinator\'s link site for programmers.' },
  { topic: 'Technology', name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/', kind: 'news', expect: /Technology Review/i, about: 'Emerging technology and what it means, from MIT.' },
  { topic: 'Technology', name: 'TechCrunch', url: 'https://techcrunch.com/feed/', kind: 'news', expect: /TechCrunch/i, about: 'Startup and technology industry news.' },
  // Science
  { topic: 'Science', name: 'Quanta Magazine', url: 'https://www.quantamagazine.org/feed/', kind: 'blog', expect: /Quanta/i, about: 'Clear writing on maths, physics, biology and computer science.' },
  { topic: 'Science', name: 'NASA News', url: 'https://www.nasa.gov/news-release/feed/', kind: 'news', expect: /NASA/i, about: 'Official news releases from NASA.' },
  { topic: 'Science', name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/all.xml', kind: 'news', expect: /ScienceDaily/i, about: 'Summaries of new research across all of science.' },
  { topic: 'Science', name: 'Nature', url: 'https://www.nature.com/nature.rss', kind: 'news', expect: /Nature/i, about: 'News and research from the journal Nature.' },
  { topic: 'Science', name: 'Phys.org', url: 'https://phys.org/rss-feed/', kind: 'news', expect: /Phys\.org/i, about: 'Physics, space, earth science and technology news.' },
  // Design
  { topic: 'Design', name: 'Smashing Magazine', url: 'https://www.smashingmagazine.com/feed/', kind: 'blog', expect: /Smashing/i, about: 'Web design and front-end development, in long practical articles.' },
  { topic: 'Design', name: 'A List Apart', url: 'https://alistapart.com/main/feed/', kind: 'blog', expect: /List Apart/i, about: 'Essays on designing and building for the web.' },
  { topic: 'Design', name: 'Dezeen', url: 'https://www.dezeen.com/feed/', kind: 'news', expect: /Dezeen/i, about: 'Architecture, interiors and design news.' },
  { topic: 'Design', name: 'Nielsen Norman Group', url: 'https://www.nngroup.com/feed/rss/', kind: 'blog', expect: /Nielsen|NN\/g|UX/i, about: 'Research-based articles on user experience.' },
  { topic: 'Design', name: 'Codrops', url: 'https://tympanus.net/codrops/feed/', kind: 'blog', expect: /Codrops/i, about: 'Creative web design and front-end techniques with demos.' },
  // Ideas & essays
  { topic: 'Ideas & essays', name: 'Wait But Why', url: 'https://waitbutwhy.com/feed', kind: 'blog', expect: /Wait But Why/i, about: 'Long, illustrated essays on big questions. Posts rarely.' },
  { topic: 'Ideas & essays', name: 'Daring Fireball', url: 'https://daringfireball.net/feeds/main', kind: 'blog', expect: /Daring Fireball/i, about: "John Gruber's writing on Apple, technology and design." },
  { topic: 'Ideas & essays', name: 'kottke.org', url: 'https://feeds.kottke.org/main', kind: 'blog', expect: /kottke/i, about: "Jason Kottke's long-running blog of interesting things." },
  { topic: 'Ideas & essays', name: "Seth's Blog", url: 'https://seths.blog/feed/', kind: 'blog', expect: /Seth/i, about: 'Short daily posts from Seth Godin on work and marketing.' },
  { topic: 'Ideas & essays', name: 'The Marginalian', url: 'https://www.themarginalian.org/feed/', kind: 'blog', expect: /Marginalian/i, about: 'Maria Popova on books, art, science and meaning.' },
  // Podcasts
  { topic: 'Podcasts', name: '99% Invisible', url: 'https://feeds.simplecast.com/BqbsxVfO', kind: 'podcast', expect: /99% Invisible/i, about: 'Stories about the design hidden in everyday things.' },
  { topic: 'Podcasts', name: 'Up First (NPR)', url: 'https://feeds.npr.org/510318/podcast.xml', kind: 'podcast', expect: /Up First/i, about: 'The day\'s top news from NPR in about 15 minutes.' },
  { topic: 'Podcasts', name: 'The Daily', url: 'https://feeds.simplecast.com/54nAGcIl', kind: 'podcast', expect: /The Daily/i, about: 'One big news story a day from The New York Times.' },
  { topic: 'Podcasts', name: 'Freakonomics Radio', url: 'https://feeds.simplecast.com/Y8lFbOT4', kind: 'podcast', expect: /Freakonomics/i, about: 'The hidden side of everything, from economics to everyday life.' },
];
