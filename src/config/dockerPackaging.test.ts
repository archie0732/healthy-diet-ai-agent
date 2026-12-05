import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { ROOT_DIR } from '../server/workspacePaths';

describe('Docker packaging', () => {
  test('Dockerfile copies agent_config.json into /app', () => {
    const dockerfilePath = path.join(ROOT_DIR, 'Dockerfile');
    const dockerfile = readFileSync(dockerfilePath, 'utf8');

    expect(dockerfile).toMatch(/COPY\s+agent_config\.json\s+\.\/agent_config\.json/);
  });

  test('Dockerfile only copies files tracked in git', () => {
    const dockerfile = readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8');

    // Root AGENT.md and docs/ are gitignored, so a fresh clone cannot build with them.
    expect(dockerfile).not.toMatch(/COPY\s+AGENT\.md/);
    expect(dockerfile).not.toMatch(/COPY\s+docs\s/);
  });

  test('compose builds the agent locally by default and can run the published image', () => {
    const compose = readFileSync(path.join(ROOT_DIR, 'compose.yml'), 'utf8');

    expect(compose).toMatch(/image:\s+\$\{IMAGE_NAME:-ghcr\.io\/archie0732\/healthy-diet-ai-agent:main\}/);
    // Deployment is manual: the host sets AGENT_PULL_POLICY=always to run the
    // published image instead of building from source.
    expect(compose).toMatch(/pull_policy:\s+\$\{AGENT_PULL_POLICY:-build\}/);
    expect(compose).toMatch(/\n\s+build:\s+\.\s*\n/);
  });

  test('env example documents the deployment image override', () => {
    const envExamplePath = path.join(ROOT_DIR, '.env.example');
    const envExample = readFileSync(envExamplePath, 'utf8');

    expect(envExample).toMatch(
      /IMAGE_NAME=ghcr\.io\/archie0732\/healthy-diet-ai-agent:main/,
    );
  });

  test('publish workflow pushes a tested image to GHCR', () => {
    const workflow = readFileSync(
      path.join(ROOT_DIR, '.github', 'workflows', 'publish.yml'),
      'utf8',
    );

    expect(workflow).toMatch(/run:\s+bun run test/);
    expect(workflow).toMatch(/needs:\s+test/);
    expect(workflow).toMatch(/REGISTRY:\s+ghcr\.io/);
    expect(workflow).toMatch(/push:\s+true/);
  });

  test('no workflow runs on a self-hosted runner', () => {
    const workflowsDir = path.join(ROOT_DIR, '.github', 'workflows');
    const workflows = readdirSync(workflowsDir).filter((file) => file.endsWith('.yml'));

    expect(workflows.length).toBeGreaterThan(0);

    // This repository is public, so a job on a machine we own could be reached
    // by a fork's pull request. Deployment happens by hand on the host instead.
    const onOwnHardware = workflows.filter((file) =>
      /self-hosted/i.test(readFileSync(path.join(workflowsDir, file), 'utf8')),
    );

    expect(onOwnHardware).toEqual([]);
  });
});
