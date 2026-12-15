/**
 * Runs before every test file.
 *
 * The engines of this computer are switched off, so no test can start the
 * real Claude Code, Codex or Gemini of whoever runs the tests (which would
 * use their plan). A test about those engines switches them back on for
 * itself and stands in for each program.
 */
process.env.APPLICABLE_LOCAL_ENGINES = "0";
