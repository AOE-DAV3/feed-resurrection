// Starter feed directory: well-known public, free feeds, grouped by topic, for a new reader who
// doesn't know what to add. Generated from scripts/directory-candidates.mjs: only feeds that passed
// scripts/check-directory.mjs on every one of 8 runs from GitHub Actions (fetched, parsed as a feed, the
// publisher's own title, posting recently) are listed. A weekly workflow re-checks them.

export const VERIFIED = { on: '2026-11-29', runs: 8, lastRun: 'https://github.com/AOE-DAV3/feed-resurrection/actions/runs/46284778358' };

export const DIRECTORY = [
  {
    topic: "News",
    feeds: [
      { name: "BBC News", url: "https://feeds.bbci.co.uk/news/rss.xml", kind: "news", about: "Top stories from the BBC, UK and world.", checked: { items: 23, title: "BBC News" } },
      { name: "NPR News", url: "https://feeds.npr.org/1001/rss.xml", kind: "news", about: "US and world news from National Public Radio.", checked: { items: 10, title: "NPR Topics: News" } },
      { name: "Al Jazeera English", url: "https://www.aljazeera.com/xml/rss/all.xml", kind: "news", about: "International news from Doha, strong on the Middle East and Africa.", checked: { items: 25, title: "Al Jazeera – Breaking News, World News and Video from Al Jazeera" } },
      { name: "DW News", url: "https://rss.dw.com/rdf/rss-en-all", kind: "news", about: "World news in English from Germany's public broadcaster.", checked: { items: 144, title: "Deutsche Welle" } },
    ],
  },
  {
    topic: "Technology",
    feeds: [
      { name: "The Verge", url: "https://www.theverge.com/rss/index.xml", kind: "news", about: "Technology, science and culture news and reviews.", checked: { items: 10, title: "The Verge" } },
      { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index", kind: "news", about: "In-depth technology news, science and policy.", checked: { items: 20, title: "Ars Technica" } },
      { name: "MIT Technology Review", url: "https://www.technologyreview.com/feed/", kind: "news", about: "Emerging technology and what it means, from MIT.", checked: { items: 10, title: "MIT Technology Review" } },
      { name: "TechCrunch", url: "https://techcrunch.com/feed/", kind: "news", about: "Startup and technology industry news.", checked: { items: 20, title: "TechCrunch" } },
    ],
  },
  {
    topic: "Science",
    feeds: [
      { name: "Quanta Magazine", url: "https://www.quantamagazine.org/feed/", kind: "blog", about: "Clear writing on maths, physics, biology and computer science.", checked: { items: 5, title: "Quanta Magazine" } },
      { name: "NASA News", url: "https://www.nasa.gov/news-release/feed/", kind: "news", about: "Official news releases from NASA.", checked: { items: 10, title: "NASA" } },
      { name: "ScienceDaily", url: "https://www.sciencedaily.com/rss/all.xml", kind: "news", about: "Summaries of new research across all of science.", checked: { items: 60, title: "Latest Science News -- ScienceDaily" } },
      { name: "Phys.org", url: "https://phys.org/rss-feed/", kind: "news", about: "Physics, space, earth science and technology news.", checked: { items: 30, title: "Phys.org - latest science and technology news stories" } },
    ],
  },
  {
    topic: "Design",
    feeds: [
      { name: "Smashing Magazine", url: "https://www.smashingmagazine.com/feed/", kind: "blog", about: "Web design and front-end development, in long practical articles.", checked: { items: 40, title: "Articles on Smashing Magazine — For Web Designers And Developers" } },
      { name: "Dezeen", url: "https://www.dezeen.com/feed/", kind: "news", about: "Architecture, interiors and design news.", checked: { items: 50, title: "Dezeen" } },
      { name: "Nielsen Norman Group", url: "https://www.nngroup.com/feed/rss/", kind: "blog", about: "Research-based articles on user experience.", checked: { items: 20, title: "NN/g latest articles and announcements" } },
      { name: "Codrops", url: "https://tympanus.net/codrops/feed/", kind: "blog", about: "Creative web design and front-end techniques with demos.", checked: { items: 10, title: "Codrops" } },
    ],
  },
  {
    topic: "Ideas & essays",
    feeds: [
      { name: "Daring Fireball", url: "https://daringfireball.net/feeds/main", kind: "blog", about: "John Gruber's writing on Apple, technology and design.", checked: { items: 48, title: "Daring Fireball" } },
      { name: "kottke.org", url: "https://feeds.kottke.org/main", kind: "blog", about: "Jason Kottke's long-running blog of interesting things.", checked: { items: 60, title: "kottke.org" } },
      { name: "Seth's Blog", url: "https://seths.blog/feed/", kind: "blog", about: "Short daily posts from Seth Godin on work and marketing.", checked: { items: 10, title: "Seth's Blog" } },
      { name: "The Marginalian", url: "https://www.themarginalian.org/feed/", kind: "blog", about: "Maria Popova on books, art, science and meaning.", checked: { items: 20, title: "The Marginalian" } },
    ],
  },
  {
    topic: "Podcasts",
    feeds: [
      { name: "99% Invisible", url: "https://feeds.simplecast.com/BqbsxVfO", kind: "podcast", about: "Stories about the design hidden in everyday things.", checked: { items: 846, title: "99% Invisible" } },
      { name: "Up First (NPR)", url: "https://feeds.npr.org/510318/podcast.xml", kind: "podcast", about: "The day's top news from NPR in about 15 minutes.", checked: { items: 500, title: "Up First from NPR" } },
      { name: "The Daily", url: "https://feeds.simplecast.com/54nAGcIl", kind: "podcast", about: "One big news story a day from The New York Times.", checked: { items: 3052, title: "The Daily" } },
      { name: "Freakonomics Radio", url: "https://feeds.simplecast.com/Y8lFbOT4", kind: "podcast", about: "The hidden side of everything, from economics to everyday life.", checked: { items: 951, title: "Freakonomics Radio" } },
    ],
  },
];

/** Every feed in the directory, with its topic. */
export const allDirectoryFeeds = () => DIRECTORY.flatMap((t) => t.feeds.map((f) => ({ ...f, topic: t.topic })));
