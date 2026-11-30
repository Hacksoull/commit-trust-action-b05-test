import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { escapeWorkflowData, Logger } from '../../src/logger.js';
import { Redactor } from '../../src/redact.js';

describe('workflow command escaping', () => {
  it('escapes percent, carriage return and newline in workflow command data', () => {
    assert.equal(escapeWorkflowData('a%0Ab\r\nc'), 'a%250Ab%0D%0Ac');
  });

  it('escapes log messages and masks before emitting workflow commands', () => {
    let output = '';
    const logger = new Logger(new Redactor(), true, (line) => {
      output += line;
    });
    logger.info('subject %0A::error::injected');
    Logger.mask('secret%0Avalue', (line) => {
      output += line;
    });
    assert.match(output, /::info::subject %250A::error::injected/);
    assert.match(output, /::add-mask::secret%250Avalue/);
    assert.equal(output.includes('\n::error::injected'), false);
  });
});
