export interface NewsSource {
  name: string;
  url: string;
}

export const NEWS_SOURCES: NewsSource[] = [
  {
    name: 'The New York Times World',
    url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml'
  }
];