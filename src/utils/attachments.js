import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'])

function extractMarkdownImageUrls(text) {
  return Array.from(text.matchAll(/!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/g)).map((match) => match[1])
}

function extractBareImageUrls(text) {
  return Array.from(
    text.matchAll(/https?:\/\/[^\s)]+/g)
  )
    .map((match) => match[0])
    .filter((url) => {
      try {
        const parsedUrl = new URL(url)
        const extension = path.extname(parsedUrl.pathname).toLowerCase()

        return IMAGE_EXTENSIONS.has(extension) || parsedUrl.hostname.includes('githubusercontent.com')
      } catch {
        return false
      }
    })
}

export function extractIssueAttachments(optionalSection = '', fullBody = '') {
  const sourceText = `${optionalSection}\n${fullBody}`.trim()
  const urls = Array.from(new Set([...extractMarkdownImageUrls(sourceText), ...extractBareImageUrls(sourceText)]))
  let textContent = optionalSection

  for (const url of urls) {
    textContent = textContent.replace(url, '')
  }

  textContent = textContent.replace(/!\[[^\]]*]\([^)]*\)/g, '').trim()

  return {
    imageUrls: urls,
    textContent
  }
}

function inferExtensionFromResponse(response, url) {
  const contentType = response.headers.get('content-type') ?? ''

  if (contentType.includes('png')) return '.png'
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg'
  if (contentType.includes('gif')) return '.gif'
  if (contentType.includes('webp')) return '.webp'
  if (contentType.includes('svg')) return '.svg'

  try {
    const parsedUrl = new URL(url)
    const extension = path.extname(parsedUrl.pathname).toLowerCase()

    if (IMAGE_EXTENSIONS.has(extension)) {
      return extension
    }
  } catch {
    return '.img'
  }

  return '.img'
}

export async function downloadImages({ imageUrls, attachmentsDir, logger }) {
  mkdirSync(attachmentsDir, { recursive: true })

  const files = []

  for (let index = 0; index < imageUrls.length; index += 1) {
    const imageUrl = imageUrls[index]

    try {
      const response = await fetch(imageUrl)

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const arrayBuffer = await response.arrayBuffer()
      const extension = inferExtensionFromResponse(response, imageUrl)
      const filePath = path.join(attachmentsDir, `attachment-${index + 1}${extension}`)

      writeFileSync(filePath, Buffer.from(arrayBuffer))
      files.push(filePath)
    } catch (error) {
      logger(`Image download failed: ${imageUrl} (${error.message})`)
    }
  }

  return files
}
