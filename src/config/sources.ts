export interface NewsSource {
  name: string;
  url: string;
}

export const NEWS_SOURCES: NewsSource[] = [
  // {
  //   name: 'BBC News',
  //   url: 'https://feeds.bbci.co.uk/news/rss.xml'
  // },
  // {
  //   name: 'The Guardian World',
  //   url: 'https://www.theguardian.com/world/rss'
  // },
  // // {
  // //   name: 'NPR News',
  // //   url: 'https://feeds.npr.org/1001/rss.xml'
  // // },
  {
    name: 'The New York Times World',
    url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml'
  },
  // {
  //   name: 'Al Jazeera English',
  //   url: 'https://www.aljazeera.com/xml/rss/all.xml'
  // },
  // {
  //   name: 'Deutsche Welle World',
  //   url: 'https://rss.dw.com/rdf/rss-en-world'
  // },
  // {
  //   name: 'Ars Technica',
  //   url: 'https://feeds.arstechnica.com/arstechnica/index'
  // }
];