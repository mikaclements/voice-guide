// Package conversation runs sessions and their turns: it builds each turn's
// prompt, asks the model, streams the reply and records what was said, in
// text only, so typed words and spoken ones take the same path.
package conversation
