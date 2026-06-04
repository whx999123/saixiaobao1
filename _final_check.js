const fs = require('fs');
let f = fs.readFileSync('index.html', 'utf8');
const si = f.lastIndexOf('<script>');
const ei = f.lastIndexOf('</script>');
let code = f.substring(si + 8, ei).replace(/\r\n/g,'\n').replace(/\r/g,'\n');

// Write full JS to temp file and check
fs.writeFileSync('_full_check.js', code);
console.log('Wrote', code.length, 'chars to _full_check.js');

const {execSync} = require('child_process');
try {
  execSync('node --check _full_check.js', {stdio:'pipe'});
  console.log('SYNTAX OK - Full file passes node --check');
} catch(e) {
  console.log('SYNTAX ERROR:', e.stderr.toString());
}

// Also check if showPage exists
if (code.includes('function showPage')) {
  console.log('\nshowPage function: FOUND');
  const idx = code.indexOf('function showPage');
  console.log('At position:', idx);
  console.log(code.substring(idx, idx+100));
} else {
  console.log('\nshowPage function: NOT FOUND!');
}

// Check for common issues
const issues = [];
if (code.match(/<\/script>/i)) issues.push('Has </script> inside script!');
if (!code.includes('</script>')) issues.push('Script might not be closed properly');
if (issues.length) console.log('\nIssues:', issues);

// Cleanup
try { fs.unlinkSync('_full_check.js'); } catch(e) {}
