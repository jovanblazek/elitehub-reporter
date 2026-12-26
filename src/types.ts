export const LANGUAGES = ['ENGLISH', 'CZECH'] as const
export type Language = (typeof LANGUAGES)[number]

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGES.some((language) => language === value)

export type Article = {
  galnetId: string
  language: Language
  publishedAt: string
  title: string
  content: string
  imageName: string | null
}

export type Delivery = {
  guildId: string
  galnetId: string
}
