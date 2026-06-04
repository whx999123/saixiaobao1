var fs = require('fs');
var h = fs.readFileSync('index.html', 'utf8');

// Find ALL script tags
var re = /<script>([\s\S]*?)<\/script>/g;
var m;
while ((m = re.exec(h)) !== null) {
  var s = m[1];
  if (s.indexOf('var authToken') >= 0) {
    // This is the main script
    fs.writeFileSync('_test_script.js', s);
    var out = '';
    try {
      require('vm').compileFunction(s, [], { filename: 'index.html' });
      out = 'SYNTAX_OK';
    } catch(e) {
      out = 'ERROR: ' + e.message + '\n';
      if (e.lineNumber) {
        var lines = s.split('\n');
        for (var i = Math.max(0, e.lineNumber-3); i <= Math.min(lines.length-1, e.lineNumber+2); i++) {
          out += 'L' + (i+1) + ': ' + lines[i] + '\n';
        }
      }
      out += '\n---FIRST 15 LINES---\n';
      var lines2 = s.split('\n');
      for (var j = 0; j < 15 && j < lines2.length; j++) {
        var l = lines2[j];
        out += 'L' + (j+1) + '[' + l.length + ']: ' + l.substring(0, 150) + '\n';
      }
      
      // Check for weird chars in first 300 chars
      out += '\n---CHARS 290-310---\n';
      for (var k = 290; k < 310 && k < s.length; k++) {
        out += k + ':' + s.charCodeAt(k).toString(16) + '(' + s[k] + ') ';
      }
    }
    fs.writeFileSync('_debug_out.txt', out);
    break;
  }
}
if (!fs.existsSync('_debug_out.txt')) fs.writeFileSync('_debug_out.txt', 'No main script found');
