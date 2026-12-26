import type { Article } from './types.ts'

/** Falls back to the English text, so a DeepL outage never holds back the news. */
export const translateToCzech = async (article: Article, apiKey: string): Promise<Article> => {
  const fallback: Article = { ...article, language: 'CZECH' }
  if (!apiKey) {
    console.warn('DEEPL_API_KEY is not set, skipping translation')
    return fallback
  }

  try {
    // Free-plan keys end with ":fx" and use a separate host
    const host = apiKey.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com'
    const response = await fetch(`https://${host}/v2/translate`, {
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: [article.title, article.content],
        source_lang: 'EN',
        target_lang: 'CS',
      }),
    })
    if (!response.ok) {
      throw new Error(`DeepL responded with ${response.status}: ${await response.text()}`)
    }
    const { translations } = await response.json<{ translations: { text: string }[] }>()
    return {
      ...fallback,
      title: translations[0]?.text ?? article.title,
      content: translations[1]?.text ?? article.content,
    }
  } catch (error) {
    console.error('Translation failed, using English text', error)
    return fallback
  }
}
