import type { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: 'https://quarry.efeinan.dev',
      lastModified: new Date('2027-01-01'),
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: 'https://quarry.efeinan.dev/studio',
      lastModified: new Date('2027-01-01'),
      changeFrequency: 'weekly',
      priority: 0.9,
    },
  ];
}
