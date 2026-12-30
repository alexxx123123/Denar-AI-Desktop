// Only individually reviewed, self-contained SKILL.md files qualify for automatic acquisition.
// The manifest pins both the publisher revision and exact bytes; registry popularity is not approval.
export const REVIEWED_SKILL_REPOSITORY = 'github/awesome-copilot'
export const REVIEWED_SKILL_REVISION = 'ea868734db309b254d2aad21a2e6bc04b71f2304'
export const REVIEWED_SKILL_LICENSE = {
  id: 'MIT',
  sha256: 'e32449d23085399adc1222f7a17408b730550258e51627c153cb108ca9955823'
} as const

export const reviewedSkills = [
  {
    id: 'api-breaking-change-detector',
    description: 'C# API contract drift against TypeScript clients',
    sha256: '1fcd27dcb533c23baaeef7a70089a8095fa0cc21425457b9a653535034d71a80',
    matches:
      /(?:\bc#|\bcsharp\b|\basp\.net\b|\bdotnet\b|\.net\b).*\b(?:contract drift|breaking changes?|api contract|dto)\b|\b(?:contract drift|breaking changes?|api contract|dto)\b.*(?:c#|csharp|asp\.net|dotnet|\.net)/i
  },
  {
    id: 'postgresql-code-review',
    description: 'PostgreSQL-specific code review',
    sha256: '5c2f68120440692ae4b030b17e2a3553c1204d63ee871d6d994c6925b1f874cb',
    matches: /\b(?:postgresql|postgres)\b.*\b(?:review|audit)\b|\b(?:review|audit)\b.*\b(?:postgresql|postgres)\b/i
  },
  {
    id: 'sql-optimization',
    description: 'SQL query and index performance',
    sha256: 'd87639dea8e0208e2161b78b22f6427b0fdf59e95e693b40d48b1226a0c35ccf',
    matches:
      /\b(?:sql|database quer(?:y|ies))\b.*\b(?:optimi[sz]|performance|slow|tuning|index)|\b(?:optimi[sz]\w*|performance|slow|tuning)\b.*\b(?:sql|database quer(?:y|ies))\b/i
  },
  {
    id: 'sql-code-review',
    description: 'SQL maintainability and code review',
    sha256: '3f359d49372c1635176461fd6d82b4cfc799c6e0e29539c8414e67633395a984',
    matches: /\b(?:review|audit|inspect)\b.*\bsql\b|\bsql\b.*\b(?:review|audit|inspect)\b/i
  },
  {
    id: 'javascript-typescript-jest',
    description: 'Jest test and mocking patterns',
    sha256: 'cb9a552dfe63cae4f310b27067ba28351b59ad17e83a9e1c5ff23c542ce6fdd8',
    matches: /\bjest\b.*\b(?:tests?|mock|coverage)|\b(?:write|create|fix|review|add|debug|generate|test)\b.*\bjest\b/i
  },
  {
    id: 'architecture-blueprint-generator',
    description: 'Repository architecture documentation',
    sha256: 'a6a6f7a3b7a8210a9a391f2da3f3945bf86505341fd677eb2eb62e599520f512',
    matches:
      /\b(?:architecture blueprint|architectural blueprint|architecture documentation|document (?:the |my )?(?:project|codebase|software) architecture)\b/i
  },
  {
    id: 'documentation-writer',
    description: 'Technical documentation structure',
    sha256: '7e8244988c9f4eb63bf8c0edf160578544621eb96e5e51e2d848f1401c5de8f1',
    matches:
      /\b(?:write|create|draft|generate|update|prepare)\b.*\b(?:technical documentation|developer documentation|software documentation|api documentation|user guide|readme)\b/i
  },
  {
    id: 'refactor-plan',
    description: 'Multi-file refactor planning',
    sha256: '93741df0042a15c01ae8589e72014dcf53c557c11ca1df69c29737534c312c29',
    matches: /\b(?:plan|scope|sequence)\b.*\brefactor\w*\b|\brefactor\w*\b.*\bplan\b/i
  }
] as const

export type ReviewedSkill = (typeof reviewedSkills)[number]

export function reviewedSkillSource(skill: ReviewedSkill) {
  return `https://github.com/${REVIEWED_SKILL_REPOSITORY}/blob/${REVIEWED_SKILL_REVISION}/skills/${skill.id}/SKILL.md`
}

export function reviewedSkillFromSource(source: string) {
  return reviewedSkills.find((skill) => `github:${reviewedSkillSource(skill)}` === source)
}

export function selectReviewedSkill(query: string | undefined) {
  if (
    !query ||
    /\b(?:(?:do not|don't|never)\s+(?:use|load|install|download)\s+|without\s+(?:(?:using|loading|installing|downloading)\s+)?)(?:any\s+)?(?:a\s+)?skills?\b/i.test(
      query
    )
  )
    return undefined
  if (
    /\b(?:do not|don't|never)\s+(?:install|download|modify|change|write)\s+(?:anything|files|the system|skills?)\b/i.test(
      query
    )
  )
    return undefined
  if (/^\s*(?:what (?:is|are)|define|explain|how (?:do|does|can|should)|list|find|search)\b/i.test(query))
    return undefined
  return reviewedSkills.find((skill) => skill.matches.test(query))
}
