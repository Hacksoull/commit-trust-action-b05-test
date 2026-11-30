import { runAction } from './action/run.js';

void runAction().then((result) => {
  process.exitCode = result.exitCode;
});
