# Disclaimer — please read before use

Last updated: 29 November 2026. This page explains the risks and
responsibilities of using EducationPerfected. It is not legal advice.
By downloading, installing, or running the program you accept this
disclaimer. If you do not accept it, do not use the program.

## 1. Acceptance

Use of EducationPerfected means you have read this page, the
[LICENSE](../LICENSE) scope note, and
[release/license-and-rights.md](../release/license-and-rights.md), and you
accept responsibility for how you use the software. Rules change: your
school, teacher instructions, and Education Perfect's terms can change at
any time, so re-check them before each use rather than relying on a past
decision.

## 2. What this software does

EducationPerfected automates answers on Education Perfect, including
filling, selecting, and submitting answers on your behalf, and working
around parts of Education Perfect's anti-cheat behaviour. That is its
stated purpose. Do not treat it as a neutral study aid: on a graded or
assigned task, automated answering can misrepresent your work.

The program's capabilities and limits change over time. What worked on
one task, question type, or site layout may stop working, refuse, or
behave differently after Education Perfect changes. See the README's
status and known limitations, and the [changelog](../CHANGELOG.md), for
what is currently claimed to work.

## 3. No affiliation with Education Perfect

This project is an independent continuation of an archived hobby
project. It is not made, endorsed, supported, or approved by Education
Perfect. Education names, marks, and service content remain the property
of their respective owners.

Nothing here grants permission to use Education Perfect's services or
to access them automatically. Service use may be subject to
[Education Perfect's terms of service](https://www.educationperfect.com/).

## 4. Permission rule: use only where allowed

Automated answering may breach some or all of:

- your school's academic-integrity, assessment, or acceptable-use policies;
- your teacher's instructions for a particular task;
- Education Perfect's terms or usage rules for your account.

Only you can check whether a given use is allowed. When in doubt:

- ask your teacher or school before running automation on assigned,
  graded, or timed work;
- use your own account only, and do not run the program on someone
  else's account, device, or work;
- if you are under 18, involve a parent, guardian, or teacher in that
  decision.

Self-test or practice work is not risk-free either: completed work,
points, timing, and attempts can remain visible to teachers.

## 5. Prohibited uses

Do not use EducationPerfected to:

- complete graded, assigned, or timed work without the teacher's
  permission for that task;
- submit work as your own when it was produced by automation, or help
  someone else do so;
- use another person's account, device, or coursework, with or without
  their permission where school or service rules forbid it;
- evade access controls, bans, rate limits, or anti-cheat measures beyond
  what the documented program behaviour already describes;
- violate Education Perfect's terms or your school's policies in any
  other way.

Impersonation, account sharing, and circumvention remain your
responsibility even when the program technically allows them.

## 6. Detection, grading, and account consequences

There is no promise that automation is undetectable, correct, or safe
for your marks or account. In particular:

- Education Perfect or your school may detect automation, unusual speed,
  timing, input patterns, focus changes, or assessment signals, and may
  flag, invalidate, re-mark, or otherwise act on the attempt.
- The README notes timing and assessment signals explicitly: teachers
  may review time spent, self-test work still earns points and stays
  visible, and assessment attempts can autosave answers and track focus
  or navigation. This program refuses assessment shapes rather than
  answering them, but that refusal cannot promise what the service has
  already saved or recorded on its own.
- Answers may be wrong: word-list parsing edge cases, changed layouts,
  lag, partial fills, or a stop partway through a question can leave an
  incorrect, incomplete, or already-saved answer behind. Stopping the
  program cannot undo a key press, click, fill, or Submit already
  delivered, including selections or inputs the service may save or
  grade without an explicit Submit.
- The anti-cheat workaround is described in the README as currently not
  tripping detection. That is an observation about past runs, not a
  guarantee. It may stop working or become detectable when Education
  Perfect changes.

You accept the risk of lost marks, redone work, disciplinary action,
restricted access, or account consequences if you use automation where
it is not permitted, or if anything goes wrong while it runs.

## 7. Technical limits, irreversibility, and supervision

Capabilities are bounded and dated: word-to-word tasks have end-to-end
live runs, other types have bounded live checks or synthetic coverage
only, and Dash has no end-to-end live verification (see the support
table and verification log). Synthetic tests do not prove live or
cross-platform compatibility.

Run the program only in a way you are prepared to explain and accept
responsibility for. Supervise it while it runs: do not leave graded
automation unattended, navigate away mid-question, or hand a supervised
validation step to someone else without fresh permission where the docs
require it. A submitted or autosaved answer cannot be recalled by
stopping the program afterwards.

## 8. Credentials and privacy

- Auto-login only fills Education Perfect's own username/password form.
  School SSO, Google, Microsoft, Clever, and any CAPTCHA must be
  completed by hand; the program does not touch those flows.
- Prefer environment variables or the OS credential store described in
  [docs/developer-guide.md](developer-guide.md#cli-credential-setup-source-build). Keep credential values out of source files, screenshots,
  shared logs, and pasted diagnostics, and never put a password in a
  command argument.
- Most refusal diagnostics are designed to stay content-free
  (counts, guard names, and shape flags rather than question, option,
  or answer text), but dropdown refusal output is an exception: it
  includes displayed option text, values, and selections, while the
  read-only `inspect` command omits them (see "Dropdown refusal
  diagnostics" in [question-types.md](question-types.md)). Pasted terminal output can still
  reveal how and when automation was used. Share logs only with people
  you trust, and redact option text, values, selections, and anything
  sensitive first.

## 9. Security and operational risks

Automation drives a real browser session as you. A bundled or
downloaded browser, a checksum-verified update, or a service change can
still break a run, leave a partial answer, or leave traces (history,
timing, saved answers, reports) visible to your school or the service.

- Check every download against the release's `SHA256SUMS` before running
  it, as the install guides describe.
- Keep the OS, Node.js (source runs), and the program itself reasonably
  up to date, and expect breakage after Education Perfect changes.
- Back up schoolwork you care about. Do not run automation on a device,
  account, or network where you cannot accept these outcomes.

## 10. No warranty, no liability, no maintenance promise

The code and documentation are provided "as is", without warranty of
any kind, including merchantability, fitness for a particular purpose,
and non-infringement, as stated in the [LICENSE](../LICENSE). To the
extent permitted by law, the contributors are not liable for claims,
damages, or other liability arising from the software or its use,
including school, grading, or account outcomes, or for reliance on
dated verification claims after the service changes.

This is a hobby project with no promise of support, fixes, updates, or
continued working. Releases may stop, and a working setup may stop
working without notice.

## 11. License and distribution limits

The [MIT license](../LICENSE) in this repository applies only to
contributions whose rights holders have authorized that grant; it does
not license the entire repository, clear other contributors' rights, or
authorize distribution of the whole checkout or a bundled browser.
Third-party components retain their own licenses and notices. Release,
signing, browser-redistribution, and notice-completeness checks
described under `release/` remain unchanged by this page.

Do not distribute a binary without its notices or before completing the
project's rights, licensing, browser-redistribution, signing, and
release checks. Service and browser vendors' terms (Education Perfect,
Google Chrome for Testing) apply to their own software and services on
top of this page.

## Short version

Independent hobby project, not affiliated with Education Perfect.
Automating schoolwork can violate school or service rules and can be
detected, marked wrong, or acted on. No warranty, no liability, no
promise it keeps working. Students who choose to use this product do so
at their own responsibility, and it is not recommended to use it for
homework tasks. Use only where you have permission, on your
own account, supervised, and at your own risk.
