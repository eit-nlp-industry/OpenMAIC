import { describe, expect, it } from 'vitest';
import {
  createParserState,
  finalizeParser,
  parseStructuredChunk,
} from '@/lib/chat/structured-output';

function collect(input: string, chunkSize: number) {
  const state = createParserState();
  const results = [];
  for (let offset = 0; offset < input.length; offset += chunkSize) {
    results.push(parseStructuredChunk(input.slice(offset, offset + chunkSize), state));
  }
  results.push(finalizeParser(state));
  return {
    text: results.flatMap((result) => result.textChunks).join(''),
    actions: results.flatMap((result) => result.actions.map((action) => action.actionName)),
  };
}

describe('structured output stream boundaries', () => {
  it.each(['t', 'te', 'tex', 'a', 'ac', 'act', 'acti', 'actio'])(
    'suppresses a prefixed array ending inside the type value %j',
    (type) => {
      const input = `Here is the classroom response: [{"type":"${type}`;
      for (let size = 1; size <= input.length; size++) {
        expect(collect(input, size), `chunk size ${size}`).toEqual({ text: '', actions: [] });
      }
    },
  );

  it.each(['[{', '[{"', '[{"ty', '[{"type"', '[{"type":', '[{ "type" : '])(
    'suppresses a prefixed array ending before the type value %j',
    (opening) => {
      const input = `Here is the classroom response: ${opening}`;
      for (let size = 1; size <= input.length; size++) {
        expect(collect(input, size), `chunk size ${size}`).toEqual({ text: '', actions: [] });
      }
    },
  );

  it.each([
    'The lesson uses [H] and ATP.',
    '[H] is a label. Here is an array example: [{"name":"tree"}].',
    'Here is an array example: [{"type":"tree"}].',
    'Here is an array example: [{"type":"te"}]',
    'See the list: [',
  ])('preserves brackets in plain speech: %s', (speech) => {
    for (let size = 1; size <= speech.length; size++) {
      expect(collect(speech, size)).toEqual({ text: speech, actions: [] });
    }
  });

  it.each(['', 'Here is the classroom response for [H]: ', '```json\n'])(
    'emits text and actions once with the prefix %j',
    (prefix) => {
      const speech = 'Follow [H] to the next panel. "Look here."';
      const input =
        prefix +
        JSON.stringify([
          { type: 'action', name: 'wb_open', params: {} },
          { type: 'text', content: speech },
          { type: 'action', name: 'wb_close', params: { nested: [[1, 2]] } },
        ]) +
        (prefix.startsWith('```') ? '\n```' : '');
      for (let size = 1; size <= input.length; size++) {
        expect(collect(input, size), `chunk size ${size}`).toEqual({
          text: speech,
          actions: ['wb_open', 'wb_close'],
        });
      }
    },
  );

  it.each(['', 'Here is the classroom response: '])(
    'preserves unescaped quotation marks in speech with the prefix %j',
    (prefix) => {
      const input =
        prefix +
        '[{"type":"text","content":"The label says "start" here."},' +
        '{"type":"action","name":"wb_open","params":{}}]';
      for (let size = 1; size <= input.length; size++) {
        expect(collect(input, size)).toEqual({
          text: 'The label says "start" here.',
          actions: ['wb_open'],
        });
      }
    },
  );

  it('streams text in order and waits for the drawing item to finish', () => {
    const state = createParserState();
    const start = parseStructuredChunk(
      '[{"type":"action","name":"wb_open"},{"type":"text","content":"Follow [H]',
      state,
    );
    expect(start.actions.map((action) => action.actionName)).toEqual(['wb_open']);
    expect(start.textChunks).toEqual(['Follow [H]']);
    expect(start.ordered).toEqual([
      { type: 'action', index: 0 },
      { type: 'text', index: 0 },
    ]);
    expect(start.isDone).toBe(false);

    const middle = parseStructuredChunk(
      ' here."},{"type":"action","name":"wb_draw_line","params":{"points":[1,2]',
      state,
    );
    expect(middle.textChunks).toEqual([' here.']);
    expect(middle.actions).toEqual([]);
    expect(middle.isDone).toBe(false);

    const end = parseStructuredChunk('}}]', state);
    expect(end.actions.map((action) => action.actionName)).toEqual(['wb_draw_line']);
    expect(end.isDone).toBe(true);
    expect(finalizeParser(state).actions).toEqual([]);
  });

  it.each(['', '```json\n'])(
    'recovers an unescaped quote and the following items at end of stream with prefix %j',
    (prefix) => {
      const input =
        prefix +
        '[{"type":"action","name":"wb_open"},' +
        '{"type":"text","content":"The screen is 27" wide."},' +
        '{"type":"action","name":"wb_draw_line","params":{"points":[0,0,1,1]}},' +
        '{"type":"text","content":"Look here."}]' +
        (prefix ? '\n```' : '');
      for (let size = 1; size <= input.length; size++) {
        expect(collect(input, size), `chunk size ${size}`).toEqual({
          text: 'The screen is 27" wide.Look here.',
          actions: ['wb_open', 'wb_draw_line'],
        });
      }
    },
  );

  it.each(['', '{"type":"text","content":"Before. "},', '{"type":"action","name":"wb_open"},'])(
    'preserves the recoverable speech prefix after a false item boundary with preceding item %j',
    (preceding) => {
      const input =
        '[' +
        preceding +
        '{"type":"text","content":"Use "}" to close the object."},' +
        '{"type":"action","name":"wb_close","params":{}}]';
      for (let size = 1; size <= input.length; size++) {
        // Preserve the baseline's text prefix, without promising recovery of
        // the malformed remainder or the following action.
        expect(collect(input, size), `chunk size ${size}`).toEqual({
          text: (preceding.includes('Before.') ? 'Before. ' : '') + 'Use ',
          actions: preceding.includes('wb_open') ? ['wb_open'] : [],
        });
      }
    },
  );

  it('executes loose action objects after a spoken sentence and hides the JSON', () => {
    const input = [
      '我先清空白板，再画一张堆的示意图。',
      '',
      '{"type":"action","name":"wb_clear","params":{}}',
      '{"type":"action","name":"wb_draw_text","params":{"content":"大顶堆","x":80,"y":40}}',
      '{"type":"action","name":"wb_draw_text","params":{"content":"数组存储","x":80,"y":80,',
    ].join('\n');
    const collected = collect(input, 11);
    expect(collected.text).toBe('我先清空白板，再画一张堆的示意图。');
    expect(collected.actions).toEqual(['wb_clear', 'wb_draw_text']);
    expect(collected.text).not.toContain('wb_clear');
  });

  it('keeps a spoken JSON example that is not a classroom action', () => {
    const speech = '我们用对象 {"name":"树"} 表示一棵树。';
    expect(collect(speech, 5).text).toBe(speech);
  });

  it('recovers speech and spotlight from a DSML tool draft and hides the markup', () => {
    const input = [
      '<|DSML|calls>',
      '<|DSML|invoke name="action">',
      '<|DSML|parameter name="name" string="true">spotlight</|DSML|parameter>',
      '<|DSML|parameter name="params" string="false">{"elementId":"text_1Jl8wjsN"}</|DSML|parameter>',
      '</|DSML|invoke>',
      '<|DSML|invoke name="text">',
      '<|DSML|parameter name="content" string="true">看这行队列：从队尾入队，从队头出队。</|DSML|parameter>',
      '</|DSML|invoke>',
      '</|DSML|calls>',
    ].join('');
    const collected = collect(input, 7);
    expect(collected.text).toBe('看这行队列：从队尾入队，从队头出队。');
    expect(collected.actions).toEqual(['spotlight']);
    expect(collected.text).not.toContain('DSML');
  });

  it('does not repair a truncated action after an unescaped quote', () => {
    const input =
      '[{"type":"action","name":"wb_open"},' +
      '{"type":"text","content":"The screen is 27" wide."},' +
      '{"type":"action","name":"wb_draw_line","params":{"points":[{"x":1}]';
    expect(collect(input, 1).actions).toEqual(['wb_open']);
  });
});
