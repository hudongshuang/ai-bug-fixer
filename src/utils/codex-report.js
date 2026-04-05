function parseMarkdownSections(markdown = '') {
  const sections = {}
  let currentSection = null
  let currentLines = []

  function flush() {
    if (!currentSection) {
      return
    }

    sections[currentSection] = currentLines.join('\n').trim()
  }

  for (const line of markdown.split('\n')) {
    const match = line.match(/^##\s+(.+?)\s*$/)

    if (match) {
      flush()
      currentSection = match[1].trim()
      currentLines = []
      continue
    }

    if (currentSection) {
      currentLines.push(line)
    }
  }

  flush()

  return sections
}

export function buildPullRequestBody({ codexReport = '', issueTitle, issueNumber, lintPassed, buildPassed }) {
  const sections = parseMarkdownSections(codexReport)
  const problemSummary = sections['问题摘要'] || `Issue #${issueNumber}：${issueTitle}`
  const rootCause = sections['根因分析'] || 'Codex 未提供明确根因分析，请结合代码变更 review。'
  const changeSummary = sections['修改说明'] || 'Codex 未提供明确修改说明，请结合代码 diff review。'
  const riskNotes = sections['风险说明'] || '请人工重点检查边界场景与回归影响。'

  return `## 问题摘要

${problemSummary}

## 根因分析

${rootCause}

## 修改说明

${changeSummary}

## 验证结果

- lint: ${lintPassed ? 'passed' : 'failed'}
- build: ${buildPassed ? 'passed' : 'failed'}

## 风险说明

${riskNotes}
`
}
