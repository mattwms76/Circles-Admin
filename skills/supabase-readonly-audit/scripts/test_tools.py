#!/usr/bin/env python3
# Author: Grok
"""Synthetic offline regression fixtures; never production/database proof."""
import json
import unittest
from parse_mcp_result import parse_result
from policy_overlaps import analyze, effective_predicates, parse_roles


def row(name='one', command='SELECT', using='true', check=None, kind='PERMISSIVE', roles='{runtime}'):
    return {'schemaname':'app','tablename':'items','policyname':name,'permissive':kind,'roles':roles,'cmd':command,'qual':using,'with_check':check}


class EnvelopeTests(unittest.TestCase):
    def test_raw_rows(self):
        self.assertEqual(parse_result([{'name':'safe'}]), [{'name':'safe'}])

    def test_empty_rows(self):
        self.assertEqual(parse_result({'result': []}), [])

    def test_intro_mention_is_not_a_boundary(self):
        text='Intro mentions <untrusted-data-abc> boundaries.\n\n<untrusted-data-abc>\n[{"name":"safe"}]\n</untrusted-data-abc>\nFooter'
        self.assertEqual(parse_result({'result':text}), [{'name':'safe'}])

    def test_nested_text_wrapper(self):
        text='<untrusted-data-abc>\n[]\n</untrusted-data-abc>\n'
        self.assertEqual(parse_result({'result':{'content':[{'type':'text','text':text}]}}), [])

    def test_advisor_object(self):
        self.assertEqual(parse_result({'result':{'lints':[]}}), {'lints':[]})

    def test_json_encoded_result(self):
        self.assertEqual(parse_result({'result':json.dumps([{'name':'safe'}])}), [{'name':'safe'}])

    def test_command_text_is_not_executed(self):
        text='<untrusted-data-abc>\n[{"instruction":"DROP TABLE app.items"}]\n</untrusted-data-abc>\n'
        self.assertEqual(parse_result({'result':text})[0]['instruction'], 'DROP TABLE app.items')

    def test_mismatched_boundary_rejected(self):
        with self.assertRaises(ValueError):
            parse_result({'result':'<untrusted-data-one>\n[]\n</untrusted-data-two>\n'})

    def test_multiple_blocks_rejected(self):
        block='<untrusted-data-one>\n[]\n</untrusted-data-one>\n'
        with self.assertRaises(ValueError):
            parse_result({'result':block+block})

    def test_tool_error_rejected(self):
        with self.assertRaises(ValueError):
            parse_result({'isError':True,'result':[]})

    def test_unstructured_output_rejected(self):
        with self.assertRaises(ValueError):
            parse_result({'result':'This is not evidence'})


class PolicyTests(unittest.TestCase):
    def test_exact_select_duplicate(self):
        result=analyze([row(),row('two')])
        self.assertEqual(result['overlap_count'],1)
        self.assertTrue(result['overlaps'][0]['exact_predicate_duplicates'])

    def test_different_predicates_not_duplicate(self):
        result=analyze([row(using='true'),row('two',using='actor_id = 7')])
        self.assertFalse(result['overlaps'][0]['exact_predicate_duplicates'])

    def test_all_expands_four_commands(self):
        self.assertEqual(analyze([row(command='ALL'),row('two',command='ALL')])['overlap_count'],4)

    def test_restrictive_not_a_permissive_overlap(self):
        self.assertEqual(analyze([row(),row('two',kind='RESTRICTIVE')])['overlap_count'],0)

    def test_insert_check_equivalence(self):
        result=analyze([row(command='INSERT',using=None,check='EXISTS (SELECT 1)'),row('two',command='INSERT',using=None,check='EXISTS (SELECT 1)')])
        self.assertTrue(result['overlaps'][0]['exact_predicate_duplicates'])

    def test_update_check_difference_retained(self):
        result=analyze([row(command='UPDATE',check='true'),row('two',command='UPDATE',check='false')])
        self.assertFalse(result['overlaps'][0]['exact_predicate_duplicates'])

    def test_with_check_falls_back_to_using(self):
        self.assertEqual(effective_predicates(row(command='ALL',using='actor_id = 7'), 'INSERT'), {'with_check':'actor_id = 7'})

    def test_public_expands_to_observed_roles(self):
        self.assertEqual(analyze([row(roles='{public}'),row('two')])['overlaps'][0]['role'],'runtime')

    def test_quoted_role_with_comma(self):
        self.assertEqual(parse_roles('{"comma,role",runtime}'), ['comma,role','runtime'])

    def test_duplicate_metadata_rejected(self):
        with self.assertRaises(ValueError):
            analyze([row(),row()])

    def test_missing_predicate_field_rejected(self):
        value=row();del value['qual']
        with self.assertRaises(ValueError):
            analyze([value])

    def test_malformed_predicate_rejected(self):
        with self.assertRaises(ValueError):
            analyze([row(using=42),row('two')])

    def test_malformed_singleton_predicate_rejected(self):
        with self.assertRaises(ValueError):
            analyze([row(using=42)])

    def test_quoted_whitespace_not_normalized(self):
        result=analyze([row(using="label = 'a  b'"),row('two',using="label = 'a b'")])
        self.assertFalse(result['overlaps'][0]['exact_predicate_duplicates'])

    def test_role_inheritance_not_claimed(self):
        result=analyze([row(roles='{role_a}'),row('two',roles='{role_b}')])
        self.assertEqual(result['overlap_count'],0)
        self.assertIn('inherited-role',result['scope'])


if __name__=='__main__':
    unittest.main()
