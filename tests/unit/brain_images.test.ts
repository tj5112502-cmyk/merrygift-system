import {test} from 'node:test';
import assert from 'node:assert/strict';
import {modelImageSource} from '../../src/brain/brain';

test('private inline image maps to Anthropic base64 without publishing a URL',()=>{
  assert.deepEqual(modelImageSource('data:image/jpeg;base64,YWJj'),{type:'base64',media_type:'image/jpeg',data:'YWJj'});
  assert.deepEqual(modelImageSource('https://example.com/image.jpg'),{type:'url',url:'https://example.com/image.jpg'});
});
test('reject malformed or oversized inline image',()=>{
  for(const value of ['data:text/html;base64,YWJj','data:image/jpeg;base64,abc','data:image/jpeg;base64,!!==','data:image/jpeg;base64,'+'a'.repeat(4_000_004)])assert.throws(()=>modelImageSource(value));
});
