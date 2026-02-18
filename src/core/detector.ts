import * as fs from 'fs'
import * as path from 'path'

export type Stack = 'node' | 'python' | 'go' | 'ruby' | 'static' | 'unknown'

export interface Detection {
  stack: Stack
  dockerfile: string | null   // path to existing Dockerfile, if any
  generated: boolean          // true if we generated the Dockerfile
}

export function detectStack(cwd = process.cwd()): Detection {
  const exists = (f: string) => fs.existsSync(path.join(cwd, f))

  // If there's already a Dockerfile, use it
  if (exists('Dockerfile')) {
    return { stack: 'unknown', dockerfile: path.join(cwd, 'Dockerfile'), generated: false }
  }

  let stack: Stack = 'unknown'

  if (exists('package.json')) stack = 'node'
  else if (exists('requirements.txt') || exists('pyproject.toml') || exists('Pipfile')) stack = 'python'
  else if (exists('go.mod')) stack = 'go'
  else if (exists('Gemfile')) stack = 'ruby'
  else if (exists('index.html')) stack = 'static'

  if (stack === 'unknown') {
    return { stack, dockerfile: null, generated: false }
  }

  return { stack, dockerfile: null, generated: true }
}

export function generateDockerfile(stack: Stack, cwd = process.cwd()): string {
  switch (stack) {
    case 'node':
      return generateNodeDockerfile(cwd)
    case 'python':
      return generatePythonDockerfile(cwd)
    case 'go':
      return generateGoDockerfile(cwd)
    case 'ruby':
      return generateRubyDockerfile(cwd)
    case 'static':
      return generateStaticDockerfile()
    default:
      throw new Error(
        'Could not detect your stack. Please create a Dockerfile manually.\n' +
        'Supported auto-detection: Node.js, Python, Go, Ruby, Static (HTML)'
      )
  }
}

function getNodeVersion(cwd: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'))
    const engines = pkg.engines?.node as string | undefined
    if (engines) {
      const match = engines.match(/(\d+)/)
      if (match) return match[1]
    }
  } catch {}
  return '20'
}

function getNodeStart(cwd: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'))
    if (pkg.scripts?.start) return 'npm start'
    if (pkg.main) return `node ${pkg.main}`
  } catch {}
  return 'node index.js'
}

function getPythonVersion(cwd: string): string {
  try {
    if (fs.existsSync(path.join(cwd, '.python-version'))) {
      return fs.readFileSync(path.join(cwd, '.python-version'), 'utf8').trim()
    }
  } catch {}
  return '3.12'
}

function generateNodeDockerfile(cwd: string): string {
  const version = getNodeVersion(cwd)
  const startCmd = getNodeStart(cwd)
  const hasYarn = fs.existsSync(path.join(cwd, 'yarn.lock'))
  const hasPnpm = fs.existsSync(path.join(cwd, 'pnpm-lock.yaml'))

  let installCmd = 'npm ci --only=production'
  if (hasYarn) installCmd = 'yarn install --frozen-lockfile --production'
  if (hasPnpm) installCmd = 'pnpm install --frozen-lockfile --prod'

  return `FROM node:${version}-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package*.json ${hasYarn ? 'yarn.lock ' : ''}${hasPnpm ? 'pnpm-lock.yaml ' : ''}./
RUN ${installCmd}

FROM base
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NODE_ENV=production
CMD ["${startCmd.split(' ')[0]}", ${startCmd.split(' ').slice(1).map(s => `"${s}"`).join(', ')}]
`
}

function generatePythonDockerfile(cwd: string): string {
  const version = getPythonVersion(cwd)
  const hasPipfile = fs.existsSync(path.join(cwd, 'Pipfile'))
  const hasPyproject = fs.existsSync(path.join(cwd, 'pyproject.toml'))

  let installStep = 'COPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt'
  if (hasPipfile) {
    installStep = 'COPY Pipfile Pipfile.lock ./\nRUN pip install pipenv && pipenv install --system --deploy'
  } else if (hasPyproject) {
    installStep = 'COPY pyproject.toml poetry.lock* ./\nRUN pip install poetry && poetry install --no-dev --no-interaction'
  }

  return `FROM python:${version}-slim
WORKDIR /app

${installStep}

COPY . .

ENV PYTHONUNBUFFERED=1
CMD ["python", "-m", "gunicorn", "--bind", "0.0.0.0:3000", "app:app"]
`
}

function generateGoDockerfile(cwd: string): string {
  // Read module name from go.mod
  let moduleName = 'app'
  try {
    const gomod = fs.readFileSync(path.join(cwd, 'go.mod'), 'utf8')
    const match = gomod.match(/^module\s+(\S+)/m)
    if (match) moduleName = match[1].split('/').pop() ?? 'app'
  } catch {}

  return `FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /app/server .

FROM alpine:3.19
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=builder /app/server .

CMD ["./server"]
`
}

function generateRubyDockerfile(cwd: string): string {
  return `FROM ruby:3.3-slim
WORKDIR /app

RUN apt-get update -qq && apt-get install -y build-essential libpq-dev nodejs

COPY Gemfile Gemfile.lock ./
RUN bundle install --without development test

COPY . .

ENV RAILS_ENV=production
ENV BUNDLE_WITHOUT=development:test

EXPOSE 3000
CMD ["bundle", "exec", "rails", "server", "-b", "0.0.0.0"]
`
}

function generateStaticDockerfile(): string {
  return `FROM nginx:alpine
COPY . /usr/share/nginx/html
RUN rm -f /usr/share/nginx/html/Dockerfile /usr/share/nginx/html/shipit.yml

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
`
}
