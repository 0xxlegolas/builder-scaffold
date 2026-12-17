/** Run every step in order on a fresh localnet and stop at the first failure. */
import { execSync } from 'node:child_process'

const steps = [
  'game:setup',
  'publish:hock',
  'offers',
  'hock',
  'redeem',
  'expire',
]

for (const step of steps) {
  console.log(`\n=== pnpm ${step} ===`)
  execSync(`pnpm run --silent ${step}`, { stdio: 'inherit' })
}
console.log('\nAll steps passed.')
