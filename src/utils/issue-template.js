const REQUIRED_SECTION_NAMES = ['问题描述', '期望结果', '实际结果']
const OPTIONAL_SECTION_NAMES = ['截图或报错信息']

const DEFAULT_SECTION_HINTS = new Set([
  '请描述当前出现的问题。',
  '请描述你认为正确的结果。',
  '请描述当前实际发生的结果。',
  '可选填写截图、控制台报错、接口报错或其他补充信息。'
])

function normalizeHeading(heading) {
  return heading.trim()
}

function normalizeContent(content) {
  return content.trim()
}

function isMeaningfulContent(content) {
  const normalizedContent = normalizeContent(content)

  return normalizedContent.length > 0 && !DEFAULT_SECTION_HINTS.has(normalizedContent)
}

export function parseIssueTemplate(body = '') {
  const sections = {}
  let currentSectionName = null
  let currentLines = []

  const lines = body.split('\n')

  function flushSection() {
    if (!currentSectionName) {
      return
    }

    sections[currentSectionName] = normalizeContent(currentLines.join('\n'))
  }

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+?)\s*$/)

    if (headingMatch) {
      flushSection()
      currentSectionName = normalizeHeading(headingMatch[1])
      currentLines = []
      continue
    }

    if (currentSectionName) {
      currentLines.push(line)
    }
  }

  flushSection()

  const missingSections = REQUIRED_SECTION_NAMES.filter((sectionName) => {
    return !isMeaningfulContent(sections[sectionName] ?? '')
  })

  return {
    sections,
    requiredSectionNames: REQUIRED_SECTION_NAMES,
    optionalSectionNames: OPTIONAL_SECTION_NAMES,
    missingSections,
    isValid: missingSections.length === 0
  }
}
