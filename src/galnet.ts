import type { Article } from './types.ts'
import { USER_AGENT } from './userAgent.ts'

export const GALNET_URL =
  'https://cms.zaonce.net/en-GB/jsonapi/node/galnet_article?sort=-created&page%5Blimit%5D=10'

type GalnetResponse = {
  data: {
    attributes: {
      title: string
      published_at: string
      field_galnet_guid: string
      field_galnet_image: string | null
      body: { value: string }
    }
  }[]
}

export const fetchGalnetArticles = async (): Promise<Article[]> => {
  const response = await fetch(GALNET_URL, { headers: { 'User-Agent': USER_AGENT } })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Galnet responded with ${response.status}`)
  }
  const { data } = await response.json<GalnetResponse>()
  return data.map(({ attributes }) => ({
    galnetId: attributes.field_galnet_guid,
    language: 'ENGLISH',
    publishedAt: attributes.published_at,
    title: attributes.title,
    content: attributes.body.value,
    imageName: attributes.field_galnet_image,
  }))
}
