"""Offering-scoped coordination; reuse existing academic command transactions."""
import os

from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError

from .command_input import command_body
from .staff import StaffUnavailable, _execute, staff_sql_command
from .staff_views import AwareDateTime
from .student_views import private_response


def enabled():
    if os.getenv('SMARTPRO_COURSE_API') != 'YES' or os.getenv('SMARTPRO_ACADEMIC_API') != 'YES':
        raise StaffUnavailable('Course management is not enabled')


@api_view(['GET'])
def catalog(request, department_id):
    enabled()
    if 'page' in request.query_params:
        if not _execute("SELECT to_regprocedure('public.smartpro_department_offering_page(uuid,uuid,text,text,text,integer,uuid,integer)') IS NOT NULL",()):
            raise StaffUnavailable('Department offering pages require candidate 054')
        q=request.query_params
        page=serializers.IntegerField(min_value=1,max_value=99999999)
        filters=(serializers.CharField(max_length=120,allow_blank=True).run_validation(q.get('q','')),
                 serializers.ChoiceField(choices=['ALL','ACTIVE','PAUSED','ARCHIVED']).run_validation(q.get('availability','ALL')),
                 page.run_validation(q.get('page')),
                 serializers.UUIDField(allow_null=True).run_validation(q.get('selected')),
                 page.run_validation(q.get('appointmentPage',1)))
        return private_response(_execute('SELECT public.smartpro_department_offering_page(%s,%s,%s,%s,%s,%s,%s,%s)',
                                         (request.user.id,department_id,request.user.role,*filters)))
    return private_response(_execute('SELECT public.smartpro_course_catalog(%s,%s,%s)',
                                    (request.user.id,department_id,request.user.role)))


@api_view(['POST'])
def appointments(request, offering_id):
    enabled()
    body=command_body(request.data,{'userId','expectedVersion','active','validUntil','responsibilities','authority','reason'})
    serializers.UUIDField().run_validation(body['userId'])
    body['expectedVersion']=serializers.IntegerField(min_value=0).run_validation(body['expectedVersion'])
    if type(body['active']) is not bool:raise ValidationError('Explicit appointment status required')
    AwareDateTime().run_validation(body['validUntil'])
    serializers.ListField(child=serializers.ChoiceField(['OVERVIEW','REQUIREMENTS','PLAN','GUIDE','EVALUATORS','SUBMISSIONS','DEADLINES','RESULTS','CORRECTIONS','HISTORY']),max_length=10).run_validation(body['responsibilities'])
    if body['authority'] is not None and not isinstance(body['authority'],dict):raise ValidationError('Instruction source required')
    body['_actingRole']=request.user.role
    return private_response(staff_sql_command('SELECT public.smartpro_appoint_course(%s,%s,%s,%s,%s)',
        request.user.id,offering_id,'APPOINT',body,request.headers.get('Idempotency-Key')))


@api_view(['POST'])
def command(request,offering_id):
    enabled()
    if not isinstance(request.data,dict):raise ValidationError('Course command required')
    action=request.data.get('action')
    if action in ('REQUEST_EXCEPTIONAL_STAGE_CORRECTION',
                  'AUTHORIZE_EXCEPTIONAL_STAGE_CORRECTION',
                  'APPLY_EXCEPTIONAL_STAGE_CORRECTION', 'APPLY_FINAL_REVISION'):
        raise ValidationError('Published results use direct Guide-to-Coordinator correction')

    fields={
        'DEADLINE':{'deadlineKey','expectedVersion','projectId','kind','target','name','dueAt','reminderHours','notifyRoles','active','reason'},
        'FRAMEWORK':{'expectedVersion','configuration','authority','reason'},
        'PLAN':{'expectedVersion','frameworkId','schedules','reason'},
        'CREATE_STAGE':{'projectId','stageKey','facultyIds','reason'},
        'REOPEN_SYNOPSIS':{'projectId','expectedCaseVersion','comment','reason'},
        'REQUEST_CORRECTION':{'reviewId','assessmentId','expectedReviewRevision','scores','reason'},
        'AUTHORIZE_CORRECTION':{'requestId','approved','reason'},
        'APPLY_CORRECTION':{'requestId','reason'},
        'PUBLISH_FINAL':{'projectId','expectedVersion','reason'},
        'REQUEST_FINAL_REVISION':{'projectId','expectedVersion','studentId','marks','reason'},
        'AUTHORIZE_FINAL_REVISION':{'requestId','approved','reason'},
        'APPLY_REQUIREMENT':{'policyId','expectedPolicyId','reason'},
        'COMPLETE_MILESTONE':{'deadlineId','projectId','reason'},
    }
    if not isinstance(action,str) or action not in fields:raise ValidationError('Supported course action required')
    optional = {'completionRole','completionScope'} & request.data.keys() if action=='DEADLINE' else set()
    if action=='REQUEST_FINAL_REVISION' and request.data.get('mode')=='STAGE_EVIDENCE':
        fields[action]={'projectId','expectedVersion','mode','reason'}
    # An exceptional stage-mark request is still the *existing* correction
    # protocol, not one of the retired exceptional API action names. Its
    # declaration must match the current publication state and the pinned
    # framework's allowFinalCorrections switch (both checked again by SQL).
    correction_actions={'REQUEST_CORRECTION','AUTHORIZE_CORRECTION','APPLY_CORRECTION'}
    if action in correction_actions and 'exceptional' in request.data:
        optional|={'exceptional'}
    body=command_body({k:v for k,v in request.data.items() if k!='action'},fields[action] | optional)
    if action in correction_actions:
        exceptional=body.pop('exceptional',False)
        if type(exceptional) is not bool:
            raise ValidationError('Choose the current stage-correction procedure')
        body['_exceptional']=exceptional
    for key in {'projectId','frameworkId','reviewId','assessmentId','requestId','studentId','policyId','expectedPolicyId','deadlineId'} & body.keys():
        serializers.UUIDField(allow_null=key=='expectedPolicyId' or (action=='DEADLINE' and key=='projectId')).run_validation(body[key])
    for key in {'expectedVersion','expectedCaseVersion','expectedReviewRevision'}&body.keys():body[key]=serializers.IntegerField(min_value=0).run_validation(body[key])
    if action=='FRAMEWORK':
        cfg=body['configuration']
        required={'stages','method','rounding','decimalPlaces','scale','allowFinalCorrections','outsidePanelAuthorizer','maxExtensionDays','publicationRoles'}
        if not isinstance(cfg,dict) or set(cfg)-{'deadlineRules','requirementPolicyIds'}!=required or any(v is None for v in cfg.values()):raise ValidationError('Complete explicit academic framework required')
        if not isinstance(cfg['stages'],list) or not 1<=len(cfg['stages'])<=10:raise ValidationError('Configure one to ten approved stages')
        for stage in cfg['stages']:
            if not isinstance(stage,dict) or set(stage)!={'key','name','schemeVersionId','schemeModeId','policyId','weight','required','opensAt','deadline'} or any(v is None for v in stage.values()):raise ValidationError('Complete stage settings required')
            for key in ['opensAt','deadline']:AwareDateTime().run_validation(stage[key])
    if action=='DEADLINE':
        AwareDateTime().run_validation(body['dueAt'])
        for field in ['deadlineKey','target','name']:body[field]=serializers.CharField(max_length=120).run_validation(body[field])
        serializers.ChoiceField(['DOCUMENT','REVISION','REVIEW','EVALUATION','MILESTONE','FINAL_SUBMISSION']).run_validation(body['kind'])
        serializers.ListField(child=serializers.IntegerField(min_value=0,max_value=8784),max_length=20).run_validation(body['reminderHours'])
        serializers.ListField(child=serializers.ChoiceField(['Student','Faculty','Coordinator','HOD']),max_length=4).run_validation(body['notifyRoles'])
        if type(body['active']) is not bool:raise ValidationError('Explicit deadline status required')
        if body['kind']=='MILESTONE':
            serializers.ChoiceField(['Student','Faculty','Coordinator','HOD']).run_validation(body.get('completionRole'))
            serializers.ChoiceField(['PROJECT','INDIVIDUAL']).run_validation(body.get('completionScope'))
    if action=='PLAN':
        if not isinstance(body['schedules'],dict) or len(body['schedules'])>10:raise ValidationError('Stage schedules required')
        for value in body['schedules'].values():AwareDateTime().run_validation(value)
    if action=='CREATE_STAGE':serializers.ListField(child=serializers.UUIDField(),max_length=50).run_validation(body['facultyIds'])
    if action in ('AUTHORIZE_CORRECTION','AUTHORIZE_FINAL_REVISION') and type(body['approved']) is not bool:
        raise ValidationError('Choose a specific decision')
    if action=='REQUEST_FINAL_REVISION':
        if body.get('mode')!='STAGE_EVIDENCE':
            body['marks']=serializers.RegexField(regex=r'^[0-9]{1,8}([.][0-9]{1,4})?$',max_length=20).run_validation(body['marks'])
        body['reason']=serializers.CharField(min_length=1,max_length=500,trim_whitespace=True).run_validation(body['reason'])
    if action=='REOPEN_SYNOPSIS':body['comment']=serializers.CharField(max_length=4000,allow_blank=True).run_validation(body['comment'])
    body['_actingRole']=request.user.role
    service='smartpro_course_command'
    if action=='DEADLINE':
        service='smartpro_course_deadline_command'
    elif action in ('REQUEST_FINAL_REVISION','AUTHORIZE_FINAL_REVISION'):
        service='smartpro_course_final_revision'
    elif action in ('APPLY_REQUIREMENT','COMPLETE_MILESTONE'):
        service='smartpro_course_auxiliary'
    sql=f'SELECT public.{service}(%s,%s,%s,%s,%s)'
    return private_response(staff_sql_command(sql,request.user.id,offering_id,action,body,request.headers.get('Idempotency-Key')))


@api_view(['GET'])
def notifications(request):
    enabled()
    if 'page' in request.query_params:
        q = request.query_params
        page = serializers.IntegerField(min_value=1,max_value=100000000).run_validation(q.get('page'))
        search = serializers.CharField(max_length=120,allow_blank=True).run_validation(q.get('q',''))
        status = serializers.ChoiceField(choices=['ALL','OVERDUE','DUE_SOON','UPCOMING']).run_validation(q.get('filter','ALL'))
        if not _execute("SELECT to_regprocedure('public.smartpro_course_notifications_page(uuid,text,integer,text,text)') IS NOT NULL",()):
            if page != 1 or search or status != 'ALL':
                raise StaffUnavailable('Deadline pages require candidate 080')
            legacy = _execute('SELECT public.smartpro_course_notifications(%s,%s)',(request.user.id,request.user.role))
            return private_response(dict(legacy,pageUnavailable=True))
        return private_response(_execute('SELECT public.smartpro_course_notifications_page(%s,%s,%s,%s,%s)',
                                         (request.user.id,request.user.role,page,search,status)))
    return private_response(_execute('SELECT public.smartpro_course_notifications(%s,%s)',(request.user.id,request.user.role)))


@api_view(['GET'])
def details(request,offering_id):
    enabled()
    return private_response(_execute('SELECT public.smartpro_course_details(%s,%s,%s)',(request.user.id,offering_id,request.user.role)))


@api_view(['GET'])
def evaluation_queue(request, offering_id):
    enabled()
    if not _execute("SELECT to_regprocedure('public.smartpro_course_evaluation_queue(uuid,uuid,text,text,text,integer)') IS NOT NULL", ()):
        raise StaffUnavailable('The evaluation queue requires candidates 048 and 049')
    query = serializers.CharField(max_length=120, allow_blank=True).run_validation(request.query_params.get('q', ''))
    status = serializers.ChoiceField(['all', 'unassigned', 'in-progress', 'published']).run_validation(
        request.query_params.get('status', 'all'))
    page = serializers.IntegerField(min_value=1, max_value=2147483647).run_validation(request.query_params.get('page', '1'))
    return private_response(_execute('SELECT public.smartpro_course_evaluation_queue(%s,%s,%s,%s,%s,%s)',
                                    (request.user.id, offering_id, request.user.role, query, status, page)))


@api_view(['GET'])
def guide_final_corrections(request):
    enabled()
    target = request.query_params.get('projectId')
    if target is not None:
        project_id = serializers.UUIDField().run_validation(target)
        page = serializers.IntegerField(min_value=1,max_value=100000000).run_validation(
            request.query_params.get('page','1'))
        supplied_anchor = request.query_params.get('anchor')
        anchor = AwareDateTime().run_validation(supplied_anchor) if supplied_anchor else None
        if not _execute("SELECT to_regprocedure('public.smartpro_guide_final_correction_project(uuid,text,uuid,integer,timestamptz)') IS NOT NULL",()):
            raise StaffUnavailable('Published correction pages require candidate 062')
        return private_response(_execute(
            'SELECT public.smartpro_guide_final_correction_project(%s,%s,%s,%s,%s)',
            (request.user.id,request.user.role,project_id,page,anchor)))
    # Legacy callers retain the old bounded response; current UI selects a
    # project from its independent paginated project-work endpoint.
    if not _execute("SELECT to_regprocedure('public.smartpro_guide_final_corrections(uuid,text)') IS NOT NULL", ()):
        raise StaffUnavailable('Direct published-result corrections require reviewed candidate 059')
    return private_response(_execute('SELECT public.smartpro_guide_final_corrections(%s,%s)',
                                     (request.user.id,request.user.role)))


@api_view(['GET'])
def final_revisions_page(request, offering_id):
    enabled()
    page = serializers.IntegerField(min_value=1,max_value=100000000).run_validation(
        request.query_params.get('page','1'))
    supplied_anchor = request.query_params.get('anchor')
    anchor = AwareDateTime().run_validation(supplied_anchor) if supplied_anchor else None
    if not _execute("SELECT to_regprocedure('public.smartpro_course_final_revisions_page(uuid,uuid,text,integer,timestamptz)') IS NOT NULL",()):
        raise StaffUnavailable('Published correction pages require candidate 062')
    return private_response(_execute(
        'SELECT public.smartpro_course_final_revisions_page(%s,%s,%s,%s,%s)',
        (request.user.id,offering_id,request.user.role,page,anchor)))


@api_view(['GET','POST'])
def presentation_panel(request, review_id):
    enabled()
    if not _execute("SELECT to_regprocedure('public.smartpro_panel_read(uuid,uuid,text,integer)') IS NOT NULL", ()):
        raise StaffUnavailable('Presentation scheduling is awaiting installation')
    if request.method == 'GET':
        page = serializers.IntegerField(min_value=1,max_value=99999999).run_validation(request.query_params.get('page',1))
        return private_response(_execute('SELECT public.smartpro_panel_read(%s,%s,%s,%s)',
            (request.user.id,review_id,request.user.role,page)))
    body = command_body(request.data,{'offeringId','expectedVersion','chairId','memberIds','startsAt','venue'})
    offering = serializers.UUIDField().run_validation(body.pop('offeringId'))
    body['reviewId'] = str(review_id)
    body['role'] = request.user.role
    body['chairId'] = str(serializers.UUIDField().run_validation(body['chairId']))
    body['memberIds'] = [str(uid) for uid in serializers.ListField(child=serializers.UUIDField(),max_length=100).run_validation(body['memberIds'])]
    body['venue'] = serializers.CharField(max_length=200).run_validation(body['venue'])
    body['expectedVersion'] = serializers.IntegerField(min_value=0).run_validation(body['expectedVersion'])
    AwareDateTime().run_validation(body['startsAt'])
    return private_response(staff_sql_command('SELECT public.smartpro_panel_schedule(%s,%s,%s,%s,%s)',
        request.user.id,offering,'PANEL_SCHEDULE',body,request.headers.get('Idempotency-Key')))


@api_view(['GET'])
def faculty_panels(request):
    enabled()
    if not _execute("SELECT to_regprocedure('public.smartpro_faculty_panel_page(uuid,integer)') IS NOT NULL", ()):
        raise StaffUnavailable('Presentation scheduling is awaiting installation')
    page = serializers.IntegerField(min_value=1,max_value=99999999).run_validation(request.query_params.get('page',1))
    return private_response(_execute('SELECT public.smartpro_faculty_panel_page(%s,%s)',(request.user.id,page)))
